#!/usr/bin/env python3
"""Build site/data/log.json from the study-log Google Sheet.

Reads the published CSV at SHEET_CSV_URL (or --csv PATH). Expected columns,
in any order: Date, Start, End, Place, Activity, Notes. An optional Minutes
column overrides the duration worked out from Start and End.
"""
from __future__ import annotations

import argparse
import csv
import io
import json
import os
import re
import sys
import urllib.request
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATE_FORMATS = ("%Y-%m-%d", "%Y/%m/%d", "%d/%m/%Y", "%d-%m-%Y", "%d %b %Y", "%d %B %Y")


def parse_date(text: str) -> str | None:
    for fmt in DATE_FORMATS:
        try:
            return datetime.strptime(text.strip(), fmt).date().isoformat()
        except ValueError:
            pass
    return None


def parse_time(text: str) -> int | None:
    """'19:30', '7:30 PM', '1930' -> minutes after midnight."""
    m = re.fullmatch(r"\s*(\d{1,2})[:.]?(\d{2})(?::\d{2})?\s*([AaPp][Mm])?\s*", text or "")
    if not m:
        return None
    h, mi, ap = int(m.group(1)), int(m.group(2)), (m.group(3) or "").lower()
    if ap == "pm" and h < 12:
        h += 12
    if ap == "am" and h == 12:
        h = 0
    return h * 60 + mi if h < 24 and mi < 60 else None


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--csv", help="read this local CSV file instead of SHEET_CSV_URL")
    ap.add_argument("--out", default=str(ROOT / "site" / "data" / "log.json"))
    args = ap.parse_args()

    if args.csv:
        text = Path(args.csv).read_text(encoding="utf-8-sig")
    else:
        url = os.environ.get("SHEET_CSV_URL", "").strip()
        if not url:
            print("SHEET_CSV_URL not set; keeping the existing log.json.")
            if not Path(args.out).exists():
                Path(args.out).write_text('{"sessions":[]}\n')
            return 0
        req = urllib.request.Request(url, headers={"User-Agent": "study-dashboard"})
        text = urllib.request.urlopen(req, timeout=60).read().decode("utf-8-sig")

    sessions, skipped = [], 0
    for row in csv.DictReader(io.StringIO(text)):
        r = {(k or "").strip().lower(): (v or "").strip() for k, v in row.items()}
        date = parse_date(r.get("date", ""))
        if not date:
            skipped += bool(any(r.values()))
            continue
        start, end = parse_time(r.get("start", "")), parse_time(r.get("end", ""))
        minutes = None
        if r.get("minutes"):
            try:
                minutes = round(float(r["minutes"]))
            except ValueError:
                pass
        if minutes is None and start is not None and end is not None:
            minutes = (end - start) % (24 * 60)  # a session may run past midnight
        fmt = lambda t: None if t is None else f"{t // 60:02d}:{t % 60:02d}"
        sessions.append({"date": date, "start": fmt(start), "end": fmt(end), "minutes": minutes or 0,
                         "place": r.get("place", ""), "activity": r.get("activity", ""), "notes": r.get("notes", "")})
    sessions.sort(key=lambda s: (s["date"], s["start"] or ""))
    Path(args.out).write_text(json.dumps({"sessions": sessions}, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(f"{len(sessions)} sessions, {sum(s['minutes'] for s in sessions) / 60:.1f} hours, {skipped} rows skipped")
    return 0


if __name__ == "__main__":
    sys.exit(main())
