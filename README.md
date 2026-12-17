# BiutyDash

[![Google Apps Script](https://img.shields.io/badge/Google%20Apps%20Script-Sheets%20Native-1E3A5F?logo=google&logoColor=white)](Code.gs)
[![Chart.js](https://img.shields.io/badge/UI-Chart.js%20%2B%20Dark%2FLight-0F766E)](dashboard.html)
[![Zero Connectors](https://img.shields.io/badge/Privacy-Data%20Stays%20in%20Sheets-334155)](appsscript.json)
[![Version](https://img.shields.io/badge/Version-1.0.0-475569)](package.json)

**An interactive, multi-platform paid media dashboard that runs natively inside Google Sheets.**

BiutyDash reads the daily CSV/sheet exports media buyers already download across **Google Ads, Meta Ads, TikTok Ads, LinkedIn, X, Microsoft, Apple Search Ads**, plus **GA4, AppsFlyer MMP, organic YouTube**, and store data (**Shopify, WooCommerce, TikTok Shop, Shopee**). It joins every source by normalized campaign name and renders KPI cards, funnels, retention views, vertical insights and breakdown tables in a fast modal dialog — with zero third-party connectors, zero recurring SaaS fees, and all data staying inside the spreadsheet.

---

## Highlights

- **Cross-channel join without ETL servers:** Normalizes dates to ISO and numbers to floats in Apps Script, then joins ad platforms with MMP (`AppsFlyer`), web analytics (`GA4`), and commerce tabs by normalized campaign key.
- **Aggregation-safe KPI engine:** Every metric carries an explicit aggregation rule. Base metrics sum; ratios (`CTR`, `CPC`, `CPM`, `ROAS`, `CPA`, `CVR`) are always recomputed from summed components and never summed across rows; averages (`ARPU`, `DAU/MAU`, `Frequency`) are labeled accurately; unique reach counts never falsely sum.
- **6 vertical presets:** Built-in editable templates for *e-commerce*, *lead generation*, *mobile app*, *SaaS*, *local business*, and *brand awareness*.
- **Minimal OAuth footprint:** Manifest scopes stay strictly sensitive-only (`spreadsheets.currentonly`, `script.container.ui`, `script.external_request`).
- **Local browser test harness:** `dev/mock.html` stubs `google.script.run` against fixture payloads so UI and formula changes can be tested locally with zero Apps Script deployment lag.

---

## Data Flow

```mermaid
flowchart LR
  A[Sheet Tabs: Google / Meta / TikTok / AppsFlyer / GA4 / Store] --> B[DataService.gs: Normalize ISO Dates & Floats]
  B --> C[js_shared.html: Campaign Key Join & Goal Classifier]
  C --> D[Safe Aggregation Engine: Recomputed Ratios & Vertical Presets]
  D --> E[dashboard.html: KPI Cards, Funnels, Retention & Breakdowns]
```

---

## Repository Structure

| File | Ships to Apps Script | Purpose |
| --- | --- | --- |
| `Code.gs` | yes | Menu, modal dialogs, version/update check, optional AI proxy, `authorize()` helper |
| `ConfigService.gs` | yes | Chunked config storage in Document Properties (under 9 KB limit) + legacy migration |
| `DataService.gs` | yes | Sheet reading, normalization, header auto-detection, zero-config first run |
| `License.gs` | yes | Optional Gumroad license check (disabled by default) |
| `Demo.gs` | yes | Seeded demo data generator plus demo configuration |
| `js_shared.html` | yes | Campaign key join, goal parser, formula engine, aggregation safety, vertical presets |
| `sidebar.html` | yes | Configuration wizard: Sources, Fields, Display, Actions |
| `dashboard.html` | yes | Interactive dashboard (Chart.js, Tom Select, dark and light themes) |
| `setApiKey.html` | yes | Optional BYOK AI endpoint and key settings |
| `appsscript.json` | yes | Manifest with minimal sensitive-only OAuth scopes |
| `dev/` | no | Local test harness, fixtures, QA ship gate, sample-workbook builder |
| `product/` | no | Bilingual install guide (`product/INSTALL.md`), buyer guide & docs |

---

## Local Development & QA Gate

```bash
node dev/test_dataservice.js   # runs the real .gs code against fixture tabs, writes dev/payload.json
node dev/server.js             # serve repo, then open http://localhost:8787/dev/mock.html
node dev/qa_scan.js            # ship gate: scans shipped files for writing/format issues
node dev/make_sample_xlsx.js   # build product/BiutyDash-Sample-Data.xlsx (requires npm install)
node dev/package.js            # build dist/BiutyDash-v<version>.zip
```

See `product/INSTALL.md` for step-by-step installation into any Google Sheet (English and Bahasa Indonesia).
