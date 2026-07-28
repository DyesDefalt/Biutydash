// Dev-only: seed a live Google Sheet with the canonical rich dataset from
// dev/dataset.js, via the Maton API gateway. After seeding, open the sheet and
// Databridge Dash auto-configures from these tabs so you can test every template.
// Never shipped to buyers.
//
// Auth: set MATON_API_KEY (or legacy MATON_KEY). One-time: authorize google-sheets
//   in Maton (`maton connection create google-sheets`). See dev/README-DEV.md.
//
// Usage:
//   MATON_API_KEY=... node dev/seed_sheet.js <spreadsheetId>
//   node dev/seed_sheet.js --dry-run          # build dataset only, no key/network
'use strict';
const dataset = require('./dataset');

const BASE = 'https://api.maton.ai/google-sheets/v4/spreadsheets/';
const KEY = process.env.MATON_API_KEY || process.env.MATON_KEY;

async function call(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: {Authorization: 'Bearer ' + KEY, 'Content-Type': 'application/json'},
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch (e) { json = {raw: text.slice(0, 500)}; }
  if (!res.ok) {
    throw new Error(method + ' ' + decodeURIComponent(url).slice(0, 140) + ' -> HTTP ' + res.status + ': ' +
      (json.error && json.error.message ? json.error.message : text.slice(0, 300)));
  }
  return json;
}

(async () => {
  const args = process.argv.slice(2);
  const {order, tabs} = dataset.build();
  const totalRows = order.reduce((s, k) => s + tabs[k].length - 1, 0);
  console.log('Dataset: ' + order.length + ' tabs, ' + totalRows + ' data rows');

  if (args.includes('--dry-run')) { console.log('Dry run OK.'); return; }
  const id = args.find(a => !a.startsWith('--'));
  if (!KEY) throw new Error('Set MATON_API_KEY (or MATON_KEY) env var');
  if (!id) throw new Error('Pass the target <spreadsheetId>');

  // Existing sheets on the target, so we add only what is missing.
  const meta = await call('GET', BASE + id + '?fields=sheets(properties(sheetId,title,gridProperties(rowCount,columnCount)))');
  const existing = {};
  (meta.sheets || []).forEach(s => { existing[s.properties.title] = s.properties; });

  const requests = [];
  order.forEach(name => {
    const rows = tabs[name].length;
    const cols = Math.max.apply(null, tabs[name].map(r => r.length));
    if (!existing[name]) {
      requests.push({addSheet: {properties: {title: name, gridProperties: {rowCount: rows + 10, columnCount: cols + 2}}}});
    } else {
      const gp = existing[name].gridProperties;
      if (gp.rowCount < rows || gp.columnCount < cols) {
        requests.push({updateSheetProperties: {
          properties: {sheetId: existing[name].sheetId, gridProperties: {rowCount: Math.max(gp.rowCount, rows), columnCount: Math.max(gp.columnCount, cols)}},
          fields: 'gridProperties(rowCount,columnCount)'
        }});
      }
    }
  });
  if (requests.length) {
    console.log('Preparing ' + requests.length + ' tab(s) ...');
    await call('POST', BASE + id + ':batchUpdate', {requests});
  }

  for (const name of order) {
    const range = "'" + name.replace(/'/g, "''") + "'!A1";
    await call('PUT', BASE + id + '/values/' + encodeURIComponent(range) + '?valueInputOption=RAW', {values: tabs[name]});
    console.log(name + ': ' + (tabs[name].length - 1) + ' rows written');
  }
  console.log('Done. Open the sheet, then Databridge Dash > Open Dashboard.');
  console.log('Sheet: https://docs.google.com/spreadsheets/d/' + id + '/edit');
})().catch(e => { console.error('ERROR: ' + e.message); process.exit(1); });
