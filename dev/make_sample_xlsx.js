// Dev-only: builds the sample-data workbook shipped with the product.
// A buyer imports it into Google Sheets (File > Import > Upload) and every tab
// is already shaped the way Databridge Dash auto-detects. The tab data comes from the
// canonical generator in dev/dataset.js (shared with dev/seed_sheet.js). Output:
//   product/DatabridgeDash-Sample-Data.xlsx
// Usage: node dev/make_sample_xlsx.js
'use strict';
const fs = require('fs');
const path = require('path');
const XLSX = require('xlsx');
const dataset = require('./dataset');

const ROOT = path.join(__dirname, '..');
const {order, tabs} = dataset.build();

// A friendly README tab so the first thing a buyer sees explains the import.
const readme = [
  ['Databridge Dash sample data'],
  [''],
  ['This workbook is a working example. Import it into Google Sheets:'],
  ['File menu, Import, Upload, then choose "Insert new sheet(s)".'],
  [''],
  ['Each tab is one data source, shaped the way Databridge Dash auto-detects.'],
  ['Install the Apps Script files (see INSTALL.md), open Databridge Dash, Open'],
  ['Dashboard, and it configures itself from these tabs. Try the Start tab in'],
  ['the sidebar to pick an industry template.'],
  [''],
  ['The data spans many platforms, goals and products on purpose, so every'],
  ['industry template has something to show. Replace a tab with your own export'],
  ['(same headers in row 1) when you are ready for real data. Delete tabs you'],
  ['do not need.'],
  [''],
  ['Tabs included:'],
  [order.join(', ') + '.']
];

const wb = XLSX.utils.book_new();
// READ ME first so the workbook opens on that tab.
XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(readme), 'READ ME FIRST');
order.forEach(name => {
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(tabs[name]), name.slice(0, 31));
});

const outPath = path.join(ROOT, 'product', 'DatabridgeDash-Sample-Data.xlsx');
XLSX.writeFile(wb, outPath);
const kb = Math.round(fs.statSync(outPath).size / 1024);
const totalRows = order.reduce((s, k) => s + tabs[k].length - 1, 0);
console.log('Wrote product/DatabridgeDash-Sample-Data.xlsx (' + (order.length + 1) + ' tabs, ' + totalRows + ' data rows, ' + kb + ' KB)');
