# Smartfren Performance Console — handoff to Hermes

A campaign monitoring console for Databridge.id. It runs as a static bundle, so
it can be served from the member area, from Cloudflare Pages, from Vercel, or
from any web server — it is not tied to Apps Script.

**Demo data only.** No credentials, no live ad-platform calls, no write paths.
Everything below is synthetic, `is_demo_data` is `true`, and the console refuses
to render a payload that says otherwise.

---

## 1. Summary

The console answers four questions, in this order:

1. **Where is the money?** Budget absorbed against the share of the plan each
   flight implies by today — not against yesterday, which is far too noisy to
   judge a month-long flight by.
2. **What happened yesterday?** Spend and results against the booked daily
   figure, with the gap in rupiah and in percent, and the ±10% / ±20% statuses
   `README.md` specifies.
3. **What is going wrong?** A deterministic analysis engine runs six detectors
   over every live campaign and ranks what it finds by severity, then money at
   risk, then how long it has been true.
4. **What do I do today?** The ranked findings become an operating checklist,
   capped at twelve so it stays a plan rather than a backlog, with the number of
   held-back findings stated rather than silently dropped.

Eight screens: Overview, KPI Targets, Daily Monitor, TikTok / Meta / Google
Actuals, Breakdowns, Insights / Alerts. Seven global controls, with filter state
in the URL so a slice of the portfolio can be linked and shared.

### What the engine detects

| Detector | Fires on | Severity |
|---|---|---|
| Pacing | Yesterday vs booked daily spend, with a streak count so one noisy day is not a critical | >10% warn, >20% critical |
| Budget absorption | Spend to date vs the share of plan the flight implies | >10% warn, >20% critical |
| Projection | End-of-flight total at the current run rate | >15% warn, >30% critical, and only after 5 days and 25% of the flight |
| KPI attainment | Results vs expected-to-date against `planned_kpi` | shortfall >10% warn, >20% critical |
| Cost per result | Actual CPR vs `cpr_target` | >10% warn, >20% critical |
| Anomaly | Z-score of yesterday against the trailing window, per campaign per metric | \|z\|>2.5 warn, >3.5 critical |
| Trend | Least-squares slope of cost per result over 7 days | >3%/day info, >8%/day warn |

Over the shipped fixture that produces **42 findings — 12 critical, 28 warning,
2 informational** across 33 live campaigns, with two campaigns correctly skipped
(one has not started, one has finished) and one reporting nothing at all.

### The AI seam

`src/lib/ai-adapter.js` defines `narrate(findings)` and `research(campaign)` and
ships `DisabledProvider`, which returns the deterministic text. **No provider is
wired up and nothing calls a network** — `CLAUDE.md` forbids credentials here and
this is your boundary.

The rule the interface enforces, rather than requests: a provider may rewrite
`title`, `why` and `action` and may add `detail`. It may **not** invent or alter
`evidence`, `severity` or `moneyAtRisk`. The merge is field-whitelisted and any
provider failure or timeout falls back to the deterministic text, so the console
degrades to plain rather than to broken. `buildResearchContext()` shows exactly
what would leave the browser: campaign name, plan, actuals and findings — no
identifier of any kind.

---

## 2. Files

Everything is under `console/`. Nothing outside that directory changed; the Apps
Script product is untouched.

```
console/
  index.html                       Vite entry, Geist self-hosted, no CDN
  package.json  vite.config.js     base './' so it works from any path
  .gitignore                       dist/ is deliberately NOT ignored
  HANDOFF.md                       this file
  public/data/demo-dashboard.json  schema v2 fixture, 35 rows, 294 daily points
  public/fonts/                    Geist + Geist Mono variable woff2
  dist/                            built bundle, committed
  src/
    main.jsx  App.jsx              shell, hash router, filter bar
    styles/tokens.css              Databridge tokens, copied verbatim
    styles/app.css                 layout and components
    lib/schema.js                  v2 contract, validation, thresholds
    lib/metrics.js                 metric registry, aggregation, formatting
    lib/pacing.js                  absorption, pacing, KPI, CPR
    lib/anomaly.js                 z-score, trend slope, streaks
    lib/engine.js                  detectors, ranking, checklist, highlights
    lib/derive.js                  per-row derivation, filtering, aggregation
    lib/ai-adapter.js              the AI interface and DisabledProvider
    lib/engine.test.mjs            18 unit tests
    components/ui.jsx              cards, pills, bars, sparkline, table
    components/charts.jsx          bar series and share bar, plain SVG
    components/findings.jsx        finding row and checklist item
    views/                         Overview, Targets, DailyMonitor, Actuals,
                                   Breakdowns, Insights
  scripts/make_fixture.mjs         deterministic fixture generator
  scripts/validate_demo.py         fixture, tokens and required controls
  scripts/check_rules.mjs          product rules from CLAUDE.md and README.md
  scripts/render_check.mjs         headless render checks, and screenshots
```

### Two defects in the starter, fixed here

- `src/index.html` loaded `../scripts/dashboard.js`, which 404s under the
  documented `python3 -m http.server --directory src`, so the demo rendered
  nothing but its loading state.
- Geist was pulled from the Google Fonts CDN, which fails offline or behind a
  CSP and falls back silently to `system-ui`, changing every column width in a
  dense table. The faces are self-hosted from `public/fonts/`, and
  `validate_demo.py` fails if a CDN link comes back.

---

## 3. Data contract

`schema_version: 2`. **v1 is byte-compatible**: every v1 field kept its name,
type and meaning, so a mapping written against v1 loads without a shim. Every
v2 addition is optional, and the console degrades to the v1 experience when it
is absent. The contract is documented in `src/lib/schema.js`, which is also what
validates it at runtime.

### Required per campaign row (unchanged from v1)

`campaign_name`, `platform`, `channel`, `campaign_group`, `metric_type`,
`start_date`, `end_date`, `planned_budget`, `planned_kpi`, `cpr_target`,
`expected_daily_spend`, `yesterday_spend`, `yesterday_result`,
`actual_spend_to_date`, `actual_result_to_date`.

### Added in v2, all optional

| Field | Shape | Why |
|---|---|---|
| `daily[]` | `{date, spend, result, impressions, clicks, cpr}` | Makes pacing, trend and anomaly detection real rather than a single yesterday-versus-expected comparison. Without it those detectors stay silent; they do not guess. |
| `breakdowns{}` | `{age\|gender\|region\|placement\|device\|creative\|audience: [{dimension, ...metrics}]}` | The Breakdowns screen. Unknown dimension keys are rendered generically rather than dropped, so a new platform dimension is additive. |
| `period` | `{start, end, as_of}` | So "expected to date" is computed rather than assumed. |
| `currency` | string, payload or row level | Defaults to `Rp`. |

### Rules that are not negotiable in the mapping

- **Absent is `null`, never `0`.** A metric a platform did not report must arrive
  as `null`. It renders as an em dash and produces no finding. Coerced to zero it
  invents an underperforming campaign, and the console has no way to tell the
  difference. `check_rules.mjs` asserts this end to end.
- **No `campaign_id`.** The validator rejects a payload that carries
  `campaign_id`, `campaignId` or `id` on a row. Campaign Name is the identity.
- **Ratios are recomputed, never summed or averaged.** CTR, CPC, CPM, CPR and
  frequency are derived from summed components. This is the single most common
  way an ads dashboard reports a number that is quietly wrong.
- **`is_demo_data`** must be `true` while this is demo data. When you connect
  real data you will set it `false` and relax that check in `schema.js` — it is
  one line, and it is deliberately in your way until then.

---

## 4. Validation — commands and real output

Run from `console/`. This is pasted output, not a description of it.

```
$ npm ci
  run `npm fund` for details

found 0 vulnerabilities

$ npm run build
✓ 33 modules transformed.
dist/index.html                   0.89 kB │ gzip:  0.54 kB
dist/assets/index-D5kZEGa3.css   14.36 kB │ gzip:  3.71 kB
dist/assets/index-D8wcSnjL.js   252.30 kB │ gzip: 76.97 kB
✓ built in 128ms

$ npm test
1..18
# tests 18
# suites 0
# pass 18
# fail 0
# cancelled 0
# skipped 0
# todo 0
# duration_ms 115.10474

$ npm run check:rules
PASS Campaign ID and campaign_id appear nowhere but the guard that rejects them, in src and in dist
PASS fixture declares is_demo_data: true
PASS the demo workspace label ships in both src and dist
PASS the only network call is the local fixture (1 fetch site)
PASS nulls survive formatting, aggregation and analysis as unavailable rather than as zero
PASS pacing thresholds are 10% warning and 20% critical, declared once in schema.js

PASS all product rules

$ npm run check:demo
PASS demo fixture: 35 rows, schema v2, is_demo_data true
PASS fixture edge cases present: 35 campaign rows, 294 daily points, 5 breakdown dimensions
PASS required global controls: DATE RANGE, PLATFORM, CHANNEL, CAMPAIGN GROUP, METRICS GOAL, PACING STATUS, Reset filters
PASS required screens: Overview, KPI Targets, Daily Monitor, TikTok Actuals, Meta Actuals, Google Actuals, Insights / Alerts
PASS Databridge tokens exact in both themes, Geist self-hosted, no font CDN
PASS Campaign ID fields absent from application files and fixture
PASS checked against src/ and the built dist/

$ npm run check:render
dark 1400px /overview              settled     7 em dashes  body 1400px in 1400px
dark 1400px /targets               settled     0 em dashes  body 1400px in 1400px
dark 1400px /monitor               settled     6 em dashes  body 1400px in 1400px
dark 1400px /actuals/tiktok        settled     0 em dashes  body 1400px in 1400px
dark 1400px /actuals/meta          settled     8 em dashes  body 1400px in 1400px
dark 1400px /actuals/google        settled     8 em dashes  body 1400px in 1400px
dark 1400px /breakdowns            settled     1 em dashes  body 1400px in 1400px
dark 1400px /insights              settled     1 em dashes  body 1400px in 1400px
… 24 further rows, 900px and light theme …

PASS rendered checks — 8 screens × 2 themes × 2 widths, no console errors, no horizontal body scroll
```

`npm run validate` runs all of it in sequence.

**What the rendered check actually asserts**, per screen per theme per width:
the screen rendered its own content rather than the loading state; no console
error and no uncaught exception; the page body does not scroll horizontally
(wide tables scroll inside their own container); an em dash appears where the
fixture has nulls; and `Campaign ID` appears nowhere in the rendered DOM. It
measures inside the page rather than inferring from a screenshot.

`npm run shots` writes full-page screenshots of all eight screens in both themes
to `dist-shots/` (git-ignored).

---

## 5. Preview

```bash
cd console
npm ci
npm run dev        # http://127.0.0.1:4173
# or, against the built bundle:
npm run build && npm run preview
```

The bundle is built with `base: './'`, so `dist/` can be dropped at any path —
a Pages root, a Vercel deployment, or `/members/console/` inside Databridge.id —
without a rewrite rule. Routing is hash-based for the same reason: a history-API
router 404s on refresh behind a plain static host.

`dist/` is committed so it can be served with no toolchain. `dist-shots/` is not.

`release/Smartfren-Console-v1.zip` is the whole project — sources, fixture,
scripts and the built `dist/` — as a single archive, for handing to someone who
is not pulling the repo. It sits outside `dist/` on purpose: a zip of the source
served from the web root of a member area is dead weight at best.

---

## 6. What you need from real data, and what has no source yet

**Fields the mapping must supply.** All fifteen required fields above. Three of
them are plan-side and will not come from an ad platform API — they come from
the media plan:

- `planned_budget`, `planned_kpi`, `cpr_target` — the targets. Everything on KPI
  Targets, and every attainment and CPR finding, rests on these.
- `expected_daily_spend` — as booked. The console shows `planned_budget ÷ days`
  next to it rather than reconciling the two, because a difference means the
  flight was re-planned and that is a question for the plan owner.
- `campaign_group` and `metric_type` — the user's own grouping and goal. These
  drive the grouping the user asked for; they are not platform fields.

**Metrics in the registry with no source in the fixture.** `reach`,
`video_views` and `engagements` are declared in `src/lib/metrics.js` and are
rendered wherever a channel reports them. The fixture does not carry them, so
they do not appear today — the Actuals screen lists what a channel did not
report rather than showing empty columns. If they are wanted, map them into
`daily[]` and they appear with no code change. `frequency` needs `reach`.

**Conversion rate is deliberately not shown on Actuals.** It is results ÷ clicks,
which only means something when the goal is a conversion; this portfolio also
carries reach, session and install goals where the ratio is meaningless or
greater than one. It stays in the registry for a conversion-only view.

**Breakdowns are flight-to-date totals** and are therefore not filtered by the
date range. The screen says so. If the platforms can supply breakdowns per day,
that is a v3 change (`breakdowns[].daily[]`) and the range would then apply.

---

## 7. Assumptions

1. **Expected-to-date is linear across the flight.** `planned_budget × (elapsed
   days ÷ total days)`. Real plans are often front- or back-weighted. If a
   weighting curve exists, it belongs in `pacing.js:budgetAbsorption`, and every
   absorption finding follows from it.
2. **`yesterday_*` means the day before `period.as_of`.** The daily series in the
   fixture ends on the as-of date. If your snapshot lands mid-morning with a
   partial day, the pacing detector will read a partial day as underspending —
   worth deciding before the first live run.
3. **A campaign outside its flight window is not judged.** One that has not
   started has not underspent, and one that has finished did not stop pacing.
   Both are listed under "Not pacing today" on Daily Monitor with the reason.
   Finished campaigns are still read for delivery and cost, just not for pace.
4. **Money at risk is a comparable magnitude, not an accounting figure.** It is
   the variance for pacing and absorption, and the premium over target for CPR.
   It exists to rank findings against each other; do not put it in a report.
5. **Checklist ticks are local to the browser** (`localStorage`), and nothing is
   written back to any platform. A tick that looked like it had been shared with
   the team, or like it had paused a campaign, would be worse than no tick.
6. **The trend detector reads `daily[].cpr` when present**, rather than
   recomputing it from two noisy numbers. If your feed does not carry it, it is
   recomputed and the detector gets slightly noisier.

---

## 8. Out of scope here

Live platform integration, credentials, any write path to an ad platform,
deployment itself, and any change to the Apps Script product. All of that is
yours, and the read-only constraint in `CLAUDE.md` carries over.
