# Japanese study dashboard

A static dashboard of Japanese study progress, published with GitHub Pages.

- `site/` is the published site. `site/plan.json` is the study timeline: edit a stage's dates, pace or decks there.
- `scripts/fetch_anki.py` downloads the Anki collection from AnkiWeb (download only) and writes `site/data/anki.json`.
- `scripts/fetch_sheet.py` reads the study-log Google Sheet (published as CSV) and writes `site/data/log.json`.
- `.github/workflows/update.yml` runs both every 6 hours, commits changed data and deploys the site.

## Setup

1. Repository secrets: `ANKIWEB_USER`, `ANKIWEB_PASS`.
2. Repository variable: `SHEET_CSV_URL` (File → Share → Publish to web → the `Log` tab as CSV).
3. Settings → Pages → Source: GitHub Actions.

The sheet's `Log` tab has one row per study session:

| Date | Start | End | Place | Activity | Notes |
|---|---|---|---|---|---|
| 2027-01-01 | 19:30 | 20:15 | Home | Kanji | RTK Part 01, first 20 |

## Running locally

```sh
python3 -m venv .venv && .venv/bin/pip install -r scripts/requirements.txt
.venv/bin/python scripts/fetch_anki.py --collection /path/to/copy/of/collection.anki2
python3 scripts/fetch_sheet.py --csv log.csv
python3 -m http.server --directory site
```

The JLPT kanji levels in `site/data/jlpt_kanji.json` come from
[davidluzgouveia/kanji-data](https://github.com/davidluzgouveia/kanji-data) (MIT).
