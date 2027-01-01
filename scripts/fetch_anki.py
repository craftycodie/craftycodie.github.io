#!/usr/bin/env python3
"""Build site/data/anki.json from an Anki collection.

By default the collection is downloaded from AnkiWeb (download only, never
upload) using ANKIWEB_USER / ANKIWEB_PASS. Pass --collection PATH to read a
local collection file instead.
"""
from __future__ import annotations

import argparse
import html
import json
import os
import re
import sys
import tempfile
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parent.parent

# note type -> (word field, reading field, meaning field)
WORD_FIELDS = {
    "LLJ - JLPT Tango Japanese": ("Tango_Vocab_Japanese", "Tango_Vocab_Furigana", "Tango_Vocab_English"),
    "Japanese sentences": ("VocabKanji", "VocabFurigana", "VocabDef"),
}
KANJI_FIELDS = ("Kanji", "Kanji Keyword")


def clean(text: str) -> str:
    text = re.sub(r"<br\s*/?>|</div>", " ", text or "")
    text = re.sub(r"<[^>]+>", "", text)
    return re.sub(r"\s+", " ", html.unescape(text)).strip()


def reading(furigana: str) -> str:
    """'食[た]べる' -> 'たべる'."""
    text = clean(furigana)
    text = re.sub(r"[^\s\[\]]+\[([^\]]*)\]", r"\1", text)
    return text.replace(" ", "")


def download_collection(workdir: Path):
    from anki.collection import Collection
    from anki.sync_pb2 import SyncCollectionResponse as R

    user, password = os.environ.get("ANKIWEB_USER"), os.environ.get("ANKIWEB_PASS")
    if not user or not password:
        return None
    col = Collection(str(workdir / "collection.anki2"))
    auth = col.sync_login(username=user, password=password, endpoint=None)
    out = col.sync_collection(auth, False)
    if out.new_endpoint:
        auth.endpoint = out.new_endpoint
    if out.required == R.FULL_UPLOAD:
        raise SystemExit("AnkiWeb has no collection to download; refusing to upload.")
    if out.required in (R.FULL_SYNC, R.FULL_DOWNLOAD):
        col.close_for_full_sync()
        col.full_upload_or_download(auth=auth, server_usn=None, upload=False)
        col.reopen(after_full_sync=True)
    return col


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--collection", help="read this local collection file instead of AnkiWeb")
    ap.add_argument("--plan", default=str(ROOT / "site" / "plan.json"))
    ap.add_argument("--out", default=str(ROOT / "site" / "data" / "anki.json"))
    args = ap.parse_args()

    plan = json.loads(Path(args.plan).read_text(encoding="utf-8"))
    tz = ZoneInfo(plan.get("timezone", "UTC"))
    rollover = timedelta(hours=plan.get("rollover_hour", 4))

    def day(ms: int) -> str:
        return (datetime.fromtimestamp(ms / 1000, tz) - rollover).date().isoformat()

    tmp = tempfile.TemporaryDirectory()
    if args.collection:
        from anki.collection import Collection
        col, source = Collection(args.collection), "local"
    else:
        col, source = download_collection(Path(tmp.name)), "ankiweb"
        if col is None:
            print("ANKIWEB_USER / ANKIWEB_PASS not set; keeping the existing anki.json.")
            return 0

    # deck id -> stage
    stage_of_deck = {}
    for d in col.decks.all_names_and_ids():
        for st in plan["stages"]:
            if any(d.name == n or d.name.startswith(n + "::") for n in st.get("decks", [])):
                stage_of_deck[d.id] = st["id"]

    # Grammar: cards in the grammar deck, grouped by a "gp::<point id>" note tag.
    gplan = plan.get("grammar") or {}
    gdecks = {d.id for d in col.decks.all_names_and_ids()
              if any(d.name == n or d.name.startswith(n + "::") for n in gplan.get("decks", []))}
    prefix = gplan.get("tag_prefix", "gp::")
    extra = gplan.get("practice_prefix", "gpv::")
    lprefix = gplan.get("lesson_prefix", "lesson::")
    lcards = {}  # cid -> (lesson number, type)
    gcards = {}  # cid -> (point id, type, counts towards the point?)
    if gdecks:
        for cid, did, odid, ctype, tags in col.db.all(
                "select c.id, c.did, c.odid, c.type, n.tags from cards c join notes n on n.id = c.nid"):
            if (odid or did) in gdecks:
                tags = tags.split()
                point = next((t[len(prefix):] for t in tags if t.lower().startswith(prefix.lower())), None)
                practice = next((t[len(extra):] for t in tags if t.lower().startswith(extra.lower())), None)
                lesson = next((t[len(lprefix):] for t in tags if t.lower().startswith(lprefix.lower())), None)
                if point or practice:
                    gcards[cid] = (point or practice, ctype, bool(point))
                if lesson:
                    lcards[cid] = (lesson, ctype)

    fields = {}  # mid -> (model name, {field name: index})
    for m in col.models.all():
        fields[m["id"]] = (m["name"], {f["name"]: i for i, f in enumerate(m["flds"])})

    cards = {}  # cid -> (nid, stage, type, ivl)
    for cid, nid, did, odid, ctype, ivl in col.db.all("select id, nid, did, odid, type, ivl from cards"):
        st = stage_of_deck.get(odid or did)
        if st:
            cards[cid] = (nid, st, ctype, ivl)

    # First review of each card since it was last reset, plus daily activity.
    first = {}
    activity = defaultdict(lambda: [0, 0])
    plan_start = min(st["start"] for st in plan["stages"])
    heat = [[0.0] * 24 for _ in range(7)]  # minutes reviewing, by weekday (Mon=0) and hour
    for rid, cid, rtype, ivl, ms in col.db.all("select id, cid, type, ivl, time from revlog order by id"):
        if cid not in cards and cid not in gcards and cid not in lcards:
            continue
        if rtype == 4:
            if ivl == 0:
                first.pop(cid, None)  # card was reset to new
            continue
        first.setdefault(cid, rid)
        a = activity[day(rid)]
        a[0] += 1
        a[1] += ms
        if day(rid) >= plan_start:
            t = datetime.fromtimestamp(rid / 1000, tz)
            heat[t.weekday()][t.hour] += ms / 60000

    stages = {st["id"]: {"total": 0, "learned": 0, "mature": 0, "daily": defaultdict(int)} for st in plan["stages"]}
    note_learned = {}  # nid -> (stage, learned?, first review ms or None)
    for cid, (nid, st, ctype, ivl) in cards.items():
        s = stages[st]
        s["total"] += 1
        learned = ctype != 0
        when = first.get(cid) if learned else None
        if learned:
            s["learned"] += 1
            if ctype == 2 and ivl >= 21:
                s["mature"] += 1
            if when:
                s["daily"][day(when)] += 1
        prev = note_learned.get(nid)
        if prev:
            learned = learned or prev[1]
            when = min(x for x in (when, prev[2]) if x) if (when or prev[2]) else None
        note_learned[nid] = (st, learned, when)

    gpoints = {}
    gdaily = defaultdict(int)
    for cid, (point, ctype, counts) in gcards.items():
        # t/l: cards that teach the point; c/cl: every card in its lesson
        g = gpoints.setdefault(point, {"t": 0, "l": 0, "c": 0, "cl": 0, "s": None, "d": None})
        g["c"] += 1
        g["cl"] += ctype != 0
        if not counts:
            continue
        g["t"] += 1
        if ctype != 0:
            g["l"] += 1
            when = day(first[cid]) if cid in first else None
            if when:
                gdaily[when] += 1
                g["s"] = min(g["s"], when) if g["s"] else when
                g["d"] = max(g["d"], when) if g["d"] else when
    for g in gpoints.values():
        if g["l"] < g["t"]:
            g["d"] = None  # only finished points have a finish date

    glessons = {}
    for cid, (lesson, ctype) in lcards.items():
        g = glessons.setdefault(lesson, {"t": 0, "l": 0, "d": None})
        g["t"] += 1
        if ctype != 0:
            g["l"] += 1
            if cid in first:
                g["d"] = max(g["d"], day(first[cid])) if g["d"] else day(first[cid])
    for g in glessons.values():
        if g["l"] < g["t"]:
            g["d"] = None

    kind = {st["id"]: st for st in plan["stages"]}
    kanji, words = [], []
    nids = list(note_learned)
    for i in range(0, len(nids), 500):
        chunk = nids[i:i + 500]
        for nid, mid, flds in col.db.all(f"select id, mid, flds from notes where id in ({','.join(map(str, chunk))})"):
            st, learned, when = note_learned[nid]
            name, idx = fields[mid]
            f = flds.split("\x1f")
            get = lambda k: f[idx[k]] if k in idx else ""
            date = day(when) if when else None
            if kind[st]["kind"] == "kanji" and KANJI_FIELDS[0] in idx:
                k = clean(get(KANJI_FIELDS[0]))
                if len(k) == 1:
                    kanji.append({"k": k, "kw": clean(get(KANJI_FIELDS[1])), "s": st, "l": learned, "d": date})
            elif kind[st]["kind"] == "vocab" and name in WORD_FIELDS:
                w, r, m = WORD_FIELDS[name]
                word = re.sub(r"\[[^\]]*\]", "", clean(get(w)))
                if word:
                    words.append({"w": word, "r": reading(get(r)), "m": clean(get(m))[:160],
                                  "s": st, "l": learned, "d": date})
    col.close()

    kanji.sort(key=lambda x: (x["s"], x["k"]))
    words.sort(key=lambda x: (x["s"], x["r"], x["w"]))
    for s in stages.values():
        s["daily"] = dict(sorted(s["daily"].items()))
    out = {
        "stages": stages,
        "activity": {d: {"reviews": a[0], "minutes": round(a[1] / 60000)} for d, a in sorted(activity.items())},
        "heat": [[round(v, 1) for v in row] for row in heat],
        "kanji": kanji,
        "words": words,
        "grammar": {"points": dict(sorted(gpoints.items())), "lessons": dict(sorted(glessons.items())),
                    "daily": dict(sorted(gdaily.items()))},
    }
    Path(args.out).write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    meta = Path(args.out).with_name("meta.json")
    meta.write_text(json.dumps({"generated": datetime.now(timezone.utc).isoformat(timespec="seconds"), "source": source}) + "\n")
    print(f"{source}: {len(kanji)} kanji, {len(words)} words, {len(gpoints)} grammar points ({len(gcards)} cards), " +
          ", ".join(f"{k} {v['learned']}/{v['total']}" for k, v in stages.items()))
    return 0


if __name__ == "__main__":
    sys.exit(main())
