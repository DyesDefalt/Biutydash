# Dev tooling (not shipped)

Everything here is for developing and testing Databridge Dash. None of it goes to
buyers: the ZIP built by `dev/package.js` contains only the 10 Apps Script files,
and `dev/qa_scan.js` never scans `dev/`. Buyers still install by hand per
`product/INSTALL.md`.

## Local tests (no network, no key)

```
npm test         # server logic: auto-detect, config round-trip, getDashboardData, BD helpers
npm run test:ui  # headless dashboard + sidebar checks per template (needs a Chromium binary)
npm run qa       # ship gate over shipped files (no em/en dashes, AI vocabulary, emoji)
npm run sample   # build product/DatabridgeDash-Sample-Data.xlsx from dev/dataset.js
```

`test:ui` finds Chromium via `CHROME_BIN`, else a Playwright Chromium under
`/opt/pw-browsers`, else it skips the browser parts with a note. Part A (the rich
dataset flowing through the real server code) always runs.

## The sample dataset

`dev/dataset.js` is the single source of truth for sample data. It generates a
deterministic, multi-platform dataset (ads across Google, Meta, TikTok, LinkedIn
and Shopee, plus YouTube organic; Appsflyer app data with retention cohorts; GA4
web and leads; a store tab with 14 beauty SKUs across 6 categories). It is broad
on purpose so every industry template has something to show. Both the shipped
sample workbook (`make_sample_xlsx.js`) and the live seeder (`seed_sheet.js`) read
from it.

## Maton gateway helpers (need a key)

These use the Maton API gateway (`https://api.maton.ai/{app}/...`) so Google API
calls run with Maton's managed OAuth, no browser needed after the one-time
connect. Set your key in the environment (never commit or paste it):

```
export MATON_API_KEY="..."      # or the legacy MATON_KEY
```

One-time, authorize the Google account that owns the sheet:

```
maton connection create google-apps-script   # open the returned URL, approve
maton connection create google-sheets         # same
maton connection list                          # confirm both are ACTIVE
```

### Deploy the Apps Script project into a sheet

```
# First time on a sheet: create the bound script and push
npm run deploy -- --parent <spreadsheetId>
# It prints a scriptId. Reuse it after that:
npm run deploy -- --script <scriptId>
# Build and validate the payload without a key or network:
npm run deploy:dry
```

After a push, open the sheet and use the Databridge Dash menu. Remote function
execution is not automated: a third-party OAuth client cannot run a
container-bound script, so testing stays manual (open the sheet, click around).

### Seed a sheet with the rich sample data

```
npm run seed -- <spreadsheetId>     # writes every dataset tab; creates tabs as needed
node dev/seed_sheet.js --dry-run    # build the dataset only, no key or network
```

Then open the sheet and `Databridge Dash > Open Dashboard`; it auto-configures from the
tabs. Use the Start tab in the sidebar to switch industry templates.

### Copy rendered values between sheets (IMPORTRANGE workaround)

```
npm run materialize -- <sourceId> <targetId>
```

Discovers the source tabs, then copies their rendered values into the target so
`IMPORTRANGE` cells do not block on authorization.

## Security

`MATON_API_KEY` is a secret. Keep it in the environment or a git-ignored file
(`dev/maton.env`, `.env`, `dev/*.key` are ignored). Do not commit, log, or share
it. If it may have leaked, rotate it at maton.ai settings.
