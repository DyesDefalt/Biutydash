# Databridge Dash listing copy (Gumroad international, Mayar / Lynk.id for Indonesia)

Databridge Dash is a Databridge.id product: the marketing-data platform for
Indonesian SMEs. Keep the product name and the parent brand together in every
listing title or byline.

Current launch pricing and the ready-to-paste store texts live in
store-copy.md (Gumroad USD 9.99, Indonesia Rp 99.000 with a first-10-buyers
promo). The long-form copy below is the full positioning reference

For the Indonesian listings, translate the copy below to Bahasa Indonesia
rather than publishing English; the structure and claims stay the same.
License keys exist on Gumroad only; local buyers activate by receipt email
instead, or skip activation entirely (the license check is optional).

---

## Title

Databridge Dash: interactive multi-platform ads dashboard inside Google Sheets. Google Ads, Meta, TikTok, GA4 and AppsFlyer in one view. No subscription, no connectors.

## Short description

Paste your daily ad exports into a Google Sheet and get a live, filterable dashboard: KPI cards, funnels, retention, campaign grouping by naming convention, custom metrics. Your data never leaves your own Google account.

## Long description

You already download the reports. Google Ads gives you a CSV. Meta gives you another. TikTok, GA4 and AppsFlyer each give you their own, with their own column names, date formats and campaign spellings. Then you spend Friday afternoon stitching them into something a client can read.

Databridge Dash is a dashboard that lives inside your Google Sheet and does the stitching for you.

**It reads the exports you already have.** No API keys to ad platforms, no connector subscription, no token that expires the night before a client call. Paste each platform's daily export into its own tab. Databridge Dash detects the platform, maps the columns, and builds the dashboard. If a mapping looks wrong you can fix it from a sidebar, the same way you would in Supermetrics, except there is nothing to renew.

**It joins campaigns across platforms by name.** The same campaign shows up as three different rows in three different exports. Databridge Dash normalizes the names (case, trailing codes, encoding leftovers) and joins ad spend with AppsFlyer installs and GA4 sessions per campaign. If you use a structured naming convention like `2026_Brand_Product_Platform_Objective`, point Databridge Dash at the token positions once and every campaign gets grouped, filtered and labeled automatically. This is the part Looker Studio makes you write regex for.

**It refuses to lie with your numbers.** Rates and averages like CTR, ROAS, frequency and DAU/MAU are never summed. Every ratio on the dashboard is recomputed from base totals, averages are marked as averages, and unique counts show a dash instead of a wrong total. When you map a column that looks like a rate, the sidebar warns you and picks a safe aggregation.

What you get on screen:

- KPI cards with change vs the previous period
- A two-metric trend chart, date presets, platform, objective and campaign group filters
- A searchable campaign filter for accounts with hundreds of campaigns
- App funnel and web funnel with step-by-step conversion rates
- D7 to D28 retention from AppsFlyer cohort columns
- Plain-language insights computed from your filtered data, with benchmarks per industry
- Campaign, ad set and daily breakdown tables, sortable, exportable to CSV
- Custom metrics from your own formulas, for example cost per signup
- Industry presets: ecommerce, lead generation, mobile app, SaaS, local services, awareness
- Dark and light theme, your brand name and color

Works with exports from Google Ads, Meta Ads, TikTok Ads, GA4 and AppsFlyer out of the box. Any other platform (LinkedIn, X, DV360, anything with a date, a campaign and numbers) maps in through the sidebar in about a minute.

**What this is not.** Databridge Dash does not fetch data from ad platforms by itself; you bring the exports, on whatever schedule you like. It is a Google Sheets tool, so it needs a Google account. The one-click demo dataset shows you everything before you touch your own data.

## FAQ

**Do I need Supermetrics or any connector?**
No. Databridge Dash reads tabs in your spreadsheet. How those tabs get filled is up to you: manual export, a connector you already pay for, or Apps Script pulls you write yourself.

**Does my data leave my Google account?**
No. Everything runs in Google Apps Script inside your own spreadsheet. The only outbound calls are the optional AI assistant (your own API key) and the optional license check.

**Which platforms are supported?**
Auto-detected: Google Ads, Meta, TikTok, GA4, AppsFlyer. Manually mappable: anything with a date column, a campaign column and numeric columns.

**Can I rename metrics for my industry?**
Yes. Purchases can become Leads, Bookings or Trials. Industry presets do this in one click and everything stays editable.

**How do updates work?**
Buy once, re-download new versions from your purchase link free for 1 year. The dashboard tells you when a newer version exists.

**Can I use it for client work?**
Yes, one license covers one person and unlimited spreadsheets you operate. Reselling or redistributing the files is not allowed.

**Refunds?**
14 days, no questions, if it does not fit your workflow.

## Honest limitations (include near the bottom of the listing)

- Data freshness equals your export freshness. There is no background sync.
- Very large accounts: tested to roughly 50,000 rows per tab; beyond that, loading slows down.
- Attribution differences between platforms do not disappear because the numbers sit in one table. Databridge Dash shows sources side by side and labels them; reconciling attribution models is still your call.

## Screenshot shot list (use the demo dataset, dark theme, then repeat 2 and 5 in light)

1. Full dashboard, top fold: filters plus KPI grid with delta chips
2. Campaign grouping pills plus naming convention tokens in the sidebar
3. App funnel and web funnel side by side
4. Campaign breakdown table with joined AppsFlyer and GA4 columns
5. Sidebar: source card with column mapping and a rate-column warning visible
6. Industry preset dropdown open in the Display tab
