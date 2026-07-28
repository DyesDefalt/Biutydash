// Dev-only: copy the RENDERED values of each tab from a source spreadsheet into
// a target copy as static data (the copy's IMPORTRANGE formulas show #REF! until
// manually authorized, which we avoid). Via the Maton API gateway. Not shipped.
//
// Auth: set MATON_API_KEY (or legacy MATON_KEY). Authorize google-sheets in Maton.
// Usage: MATON_API_KEY=... node dev/materialize_copy.js <sourceId> <targetId>
'use strict';
const BASE = 'https://api.maton.ai/google-sheets/v4/spreadsheets/';
const KEY = process.env.MATON_API_KEY || process.env.MATON_KEY;
const [SRC, DST] = process.argv.slice(2);
if (!KEY || !SRC || !DST) { console.error('Usage: MATON_API_KEY=... node dev/materialize_copy.js <sourceId> <targetId>'); process.exit(1); }

const CHUNK = 4000;

async function call(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: {Authorization: 'Bearer ' + KEY, 'Content-Type': 'application/json'},
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const text = await res.text();
  if (!res.ok) throw new Error(method + ' ' + decodeURIComponent(url).slice(0, 140) + ' -> HTTP ' + res.status + ': ' + text.slice(0, 300));
  return JSON.parse(text);
}

(async () => {
  // Discover tabs from the source rather than a hard-coded list.
  const srcMeta = await call('GET', BASE + SRC + '?fields=sheets(properties(title))');
  const TABS = (srcMeta.sheets || []).map(s => s.properties.title);
  if (!TABS.length) { console.error('Source has no tabs.'); process.exit(1); }
  console.log('Source tabs: ' + TABS.join(', '));

  for (const tab of TABS) {
    const enc = encodeURIComponent("'" + tab.replace(/'/g, "''") + "'");
    const src = await call('GET', BASE + SRC + '/values/' + enc);
    const rows = src.values || [];
    if (!rows.length) { console.log(tab + ': EMPTY in source, skipped'); continue; }
    const width = Math.max.apply(null, rows.map(r => r.length));

    // Ensure the target has this tab and enough grid room.
    const meta = await call('GET', BASE + DST + '?fields=sheets(properties(sheetId,title,gridProperties(rowCount,columnCount)))');
    let sheet = meta.sheets.find(s => s.properties.title === tab);
    if (!sheet) {
      await call('POST', BASE + DST + ':batchUpdate', {requests: [{addSheet: {properties: {title: tab, gridProperties: {rowCount: rows.length + 10, columnCount: width + 2}}}}]});
      console.log(tab + ': created in target');
    } else {
      const gp = sheet.properties.gridProperties;
      if (gp.rowCount < rows.length || gp.columnCount < width) {
        await call('POST', BASE + DST + ':batchUpdate', {requests: [{updateSheetProperties: {
          properties: {sheetId: sheet.properties.sheetId, gridProperties: {rowCount: Math.max(gp.rowCount, rows.length), columnCount: Math.max(gp.columnCount, width)}},
          fields: 'gridProperties(rowCount,columnCount)'
        }}]});
      }
    }

    for (let start = 0; start < rows.length; start += CHUNK) {
      const chunk = rows.slice(start, start + CHUNK);
      const range = "'" + tab.replace(/'/g, "''") + "'!A" + (start + 1);
      await call('PUT', BASE + DST + '/values/' + encodeURIComponent(range) + '?valueInputOption=RAW', {values: chunk});
      process.stdout.write('\r' + tab + ': ' + Math.min(start + CHUNK, rows.length) + '/' + rows.length + ' rows   ');
    }
    console.log('\r' + tab + ': ' + rows.length + ' rows x ' + width + ' cols written');
  }
  console.log('Done.');
})().catch(e => { console.error('\nERROR: ' + e.message); process.exit(1); });
