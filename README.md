# Databridge Dash

Version 2.0.0. A [Databridge.id](https://databridge.id) product.

An interactive, multi-platform ads dashboard that runs inside Google Sheets.
Reads the daily exports you already download (Google, Meta, TikTok, LinkedIn,
X, Microsoft, Apple Search Ads and more, plus GA4, AppsFlyer, organic YouTube,
and store data from Shopify, WooCommerce, TikTok Shop or Shopee), joins them by
campaign name, and renders KPI cards, funnels, retention, insights and
breakdown tables in a dialog. Configured through a sidebar. No connectors,
no subscription, data never leaves the spreadsheet.

Buyers: read `product/BUYER-GUIDE.md`. This file covers the codebase.

## Files

| File | Ships to Apps Script | Purpose |
|------|---|---------|
| `Code.gs` | yes | Menu, dialogs, version and update check, AI proxy, authorize() helper |
| `ConfigService.gs` | yes | Chunked config storage in Document Properties, legacy migration |
| `DataService.gs` | yes | Sheet reading, normalization, auto-detection, zero-config first run |
| `License.gs` | yes | Optional Gumroad license check (disabled until a product id is set) |
| `Demo.gs` | yes | Seeded demo data generator plus demo configuration |
| `js_shared.html` | yes | Shared client JS: metric registry, theme/accent helpers, campaign key join, goal parser, formula engine, aggregation safety, vertical presets |
| `styles_shared.html` | yes | Shared design system: Databridge.id palette and type tokens, dark and light themes |
| `geo_data.html` | yes | Bundled low-resolution GeoJSON (world countries + Indonesia provinces) for the geolocation map |
| `sidebar.html` | yes | Config wizard: Start, Sources, Fields, Display, Actions |
| `dashboard.html` | yes | The dashboard (Chart.js, Tom Select, dark and light themes) |
| `setApiKey.html` | yes | AI endpoint and key settings |
| `appsscript.json` | yes | Manifest. Scopes stay sensitive-only: currentonly, container.ui, external_request |
| `dev/` | no | Local test harness, fixtures, QA gate, sample-workbook and package builders |
| `product/` | no | Listing copy, landing copy, buyer guide, license text |

## Architecture

Server (Apps Script) reads configured tabs once per load, normalizes dates to
ISO and numbers to floats, and returns compact arrays. The client joins ads
rows with MMP and web-analytics rows by a normalized campaign key, classifies
goals from naming-convention rules, and does all filtering and aggregation in
the dialog. Source types: ads (paid and organic), mmp (attribution), web
(analytics), and store (commerce, with product and category breakdown). Config lives in Document Properties, chunked under the 9 KB per
property limit.

Aggregation safety: every metric carries an aggregation type. Base metrics
sum. Ratios (CTR, CPC, ROAS and friends) are always recomputed from summed
components and never summed themselves. Averages (ARPU, DAU/MAU, frequency)
average across rows and are labeled as such. Unique counts show a dash for
totals. The sidebar detects rate-like column headers on mapping and picks a
safe aggregation with an explanation.

Vertical presets (ecommerce, lead generation, mobile app, SaaS, local,
awareness) seed KPI selection, metric labels, section layout and insight
benchmarks. Everything a preset sets remains editable.

## Brand

Palette and type follow the Databridge.id guideline. `styles_shared.html` is the
single source: Deep Navy `#0B1320` and Midnight Blue `#101A2E` carry the
surfaces, Teal/Mint `#00D9A3` is the accent, Electric Blue `#3B82F6` is the
secondary data hue, Ivory `#F6F4E9` is the light canvas and Slate Gray
`#A5B1C2` is secondary text. Space Grotesk sets headings, Inter sets body copy.

Two deliberate departures from the guideline, both because this is a dense data
console inside a Sheets dialog rather than a marketing page:

- The type scale keeps the guideline's hierarchy but not its absolute sizes
  (body 14px, not 16; the largest step is 36px, not 56). `--fs-display` is
  reserved for the wordmark and empty states.
- A light theme exists. It is not in the guideline, which is dark-only, but it
  ships and buyers use it, so it is re-toned onto Ivory and Slate rather than
  dropped.

Text on a teal fill is Deep Navy, never white: white on `#00D9A3` is about
1.8:1 and fails WCAG AA. `--accent-contrast` carries this, and
`BD.applyAccent` re-derives it for a buyer's custom accent rather than assuming
white.

## Development

```
node dev/test_dataservice.js   # runs the real .gs code against fixture tabs, writes dev/payload.json
node dev/test_ui.js            # headless dashboard + sidebar checks per template (needs a Chromium binary)
node dev/server.js             # serve repo, then open http://localhost:8787/dev/mock.html
node dev/qa_scan.js            # ship gate: AI-writing tells, dashes, emoji in shipped files
node dev/make_sample_xlsx.js   # build product/DatabridgeDash-Sample-Data.xlsx (needs: npm install)
node dev/package.js            # build dist/Databridge-Dash-v<version>.zip (regenerates the sample workbook)
```

`dev/mock.html` runs the full dashboard in a browser against fixture data with
`google.script.run` stubbed, so client changes are testable without touching
Apps Script.

Dev-only Maton helpers (never shipped) push the project into a test sheet and
seed it with sample data; see `dev/README-DEV.md`. They need a `MATON_API_KEY`
and are not part of the buyer's install path.

## Selling notes

Sold as a file bundle (the ZIP from `dev/package.js`). Buyers install it
themselves the standard Apps Script way: open their Google Sheet, Extensions,
Apps Script, create the files, paste each one in, save, reload, then run once
and grant consent. `product/INSTALL.md` walks them through it in English and
Bahasa Indonesia. There is no automated deployment and no third-party service
in the buyer's path; the dev-only helpers here never ship. Buyers fetch updates
by re-downloading (the dashboard shows a notice when `UPDATE_INFO_URL` in
`Code.gs` points at a version JSON). The Gumroad license
check in `License.gs` activates when `GUMROAD_PRODUCT_ID` is set; it is a
deterrent against casual resharing, not copy protection, and it fails open so
a network problem never locks out a buyer. Keep scopes sensitive-only: do not
enable the Sheets Advanced Service or call Google REST APIs with a token, both
of which escalate to restricted scopes and, on the Marketplace route, a paid
annual security assessment.

### Distribution plan

- International storefront: Gumroad, USD 9.99 launch pricing (license keys
  come from here when licensing is switched on; currently sold without keys,
  buyers get a no-resale notice instead).
- Indonesian storefront: Mayar or Lynk.id, Rp 99.000 with a 50% launch promo
  capped at the first 10 buyers. No license keys for now; the package ships a
  bilingual NOTICE.txt against resharing. Switch the license system on (set
  GUMROAD_PRODUCT_ID) once sales justify it. Keep the delivered ZIP identical
  on all stores so updates stay one build.
- Promotion: adkivo.my.id and databridge.id for the marketing pages
  (`product/landing.md` is the draft copy), azzamadie.me for the personal
  angle: build-in-public posts, tutorials, and the demo video. Point every
  channel at the same checkout links and keep UTM tags on them so GA4 shows
  which site sells.
- Keep the GitHub repository private. The repository contains the entire
  product; a public repo is a free copy of the thing being sold.

Roadmap options, in the order the economics favor them: move core logic behind
a Web App on the seller account (hides code, enables instant updates and real
license enforcement), then a Google Workspace Marketplace listing (OAuth
verification takes 2 to 3 weeks; billing must stay external).
