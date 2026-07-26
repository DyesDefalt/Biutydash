# Databridge Dash buyer guide

Ten minutes from purchase to dashboard. No coding needed.

## 1. Make your copy

Open the purchase link and click File, then Make a copy. The copy lands in your own Google Drive with the dashboard code already inside. Rename it however you like.

## 2. Authorize it once

Open the copy. A "Databridge Dash" menu appears in the menu bar after a few seconds. Click Databridge Dash, then Open Dashboard. Google asks for permission the first time:

- Click Continue, pick your account.
- If Google says the app is not verified, click Advanced, then "Go to Databridge Dash". This warning appears because the script lives in your own copy rather than a published store app; the permissions are limited to this one spreadsheet.
- Click Allow.

Signed in to more than one Google account in the same browser? Use a window with only the account that owns the copy. Google runs spreadsheet scripts under your default account, and a mismatch causes a permissions error.

## 3. See it work before touching your data

Click Databridge Dash, then Insert Demo Data. Six sample tabs appear and the dashboard configures itself around them. Open the dashboard and click through the filters, funnels and tables. Delete the Demo tabs whenever you are done.

## 4. Bring your own exports

Create one tab per source and paste in the daily export, headers in row 1:

- Google Ads, Meta, TikTok, or any ad platform: date, campaign name, cost, impressions, clicks and whatever else the platform gives you.
- GA4: the session campaign report (long format with an event column is fine).
- AppsFlyer or another MMP: the cohort or daily report.
- Optional grouping tab: two columns, group label and campaign name.

Open the dashboard. With no saved setup, Databridge Dash scans your tabs, detects each platform and maps the columns by itself. A checklist card walks you through verifying the result.

## 5. Fine-tune from the sidebar

Databridge Dash menu, then Open Sidebar:

- **Sources**: fix any column mapping, set date format, map extra columns as custom metrics. Columns that look like rates or averages get a safe aggregation automatically, with a note explaining why.
- **Fields**: teach it your campaign naming convention (pick a sample campaign, name the token positions), adjust goal rules, add formula metrics like cost per lead.
- **Display**: pick your industry preset, rename metrics, set brand name, color, currency.
- Save, then reopen the dashboard.

## 6. Everyday use

Paste new export rows into the same tabs, then press Refresh in the dashboard header. Filters, groupings and custom metrics carry over. Export any table to CSV from the button above it.

## Troubleshooting

- **Menu missing**: reload the spreadsheet page.
- **"Storage access denied" or PERMISSION_DENIED**: open Extensions, Apps Script, choose the authorize function, press Run, and grant access. If it persists, use a browser window signed in to only one Google account.
- **Numbers look off**: check the source card mappings first; nine times out of ten a column moved in the export.
- **A metric shows a dash instead of a total**: that metric is a unique count. Adding unique users across rows would double-count people, so Databridge Dash shows a dash on purpose.

## Support

Email replies within two business days. Include a screenshot of the sidebar Sources tab and the dashboard status chip; those two answer most questions immediately.
