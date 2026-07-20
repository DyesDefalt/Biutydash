// Dev-only: builds the sample-data workbook shipped with the product.
// A buyer imports it into Google Sheets (File > Import > Upload) and every tab
// is already shaped the way BiutyDash auto-detects. Output:
//   product/BiutyDash-Sample-Data.xlsx
// Usage: node dev/make_sample_xlsx.js
'use strict';
const fs = require('fs');
const path = require('path');
const XLSX = require('xlsx');

const ROOT = path.join(__dirname, '..');
const DAYS = 60;

// Deterministic RNG (mulberry32) so the workbook is byte-stable across builds.
function rng(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rnd = rng(20260601);
const n = (base, spread) => Math.round(base * (0.7 + rnd() * spread));

// Build the date axis without Date.now(): count back from a fixed anchor.
const anchor = new Date(2026, 6, 20); // 2026-07-20, matches the demo window
const dates = [];
for (let i = DAYS - 1; i >= 0; i--) dates.push(new Date(anchor.getTime() - i * 86400000));
const p2 = x => String(x).padStart(2, '0');
const iso = d => d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate());
const dmy = d => p2(d.getDate()) + '/' + p2(d.getMonth() + 1) + '/' + d.getFullYear();

// Campaign names follow the taught convention:
// Year_Brand_Product_Platform_Placement_Objective_Audience_Goal_KPI_Strategy
const CAMPS = {
  Google: [
    '2026_DemoBrand_App_Google_UAC_Install_AllUsers_Install_CPI_Prospecting',
    '2026_DemoBrand_Shop_Google_Search_Purchase_Brand_Purchase_CPP_Prospecting',
    '2026_DemoBrand_Shop_Google_PMax_Clicks_Generic_Clicks_CPC_Prospecting'
  ],
  Meta: [
    '2026_DemoBrand_App_Meta_Feed_Install_Lookalike_Install_CPI_Prospecting',
    '2026_DemoBrand_Brand_Meta_Reels_Reach_Broad_Reach_CPM_Prospecting',
    '2026_DemoBrand_Shop_Meta_Feed_Purchase_Retarget_Purchase_CPP_Retargeting'
  ],
  TikTok: [
    '2026_DemoBrand_App_TikTok_InFeed_Install_Broad_Install_CPI_Prospecting',
    '2026_DemoBrand_Brand_TikTok_TopView_Views_Broad_Views_CPV_Prospecting'
  ],
  LinkedIn: [
    '2026_DemoBrand_SaaS_LinkedIn_Sponsored_Leads_JobTitle_Leads_CPL_Prospecting'
  ],
  YouTube: [
    '2026_DemoBrand_Brand_YouTube_Organic_Views_Subscribers_Views_Organic_Content'
  ]
};
const ALL = [].concat(CAMPS.Google, CAMPS.Meta, CAMPS.TikTok, CAMPS.LinkedIn, CAMPS.YouTube);

function aoa(header, rowsFn) {
  const out = [header];
  dates.forEach(d => rowsFn(d, out));
  return out;
}

const sheets = {};

// Google Ads: generic Conversions column, routed by campaign goal downstream.
sheets['Daily Google Ads'] = aoa(
  ['Date', 'Campaign name', 'Ad group name', 'Cost', 'Impressions', 'Engagements', 'Clicks', 'Video views', 'Conversions'],
  (d, out) => CAMPS.Google.forEach((c, ci) => {
    const impr = n(40000 + ci * 15000, 0.8);
    const clicks = Math.round(impr * (0.01 + rnd() * 0.03));
    out.push([iso(d), c, 'AG-' + (ci + 1), n(900000, 0.7), impr, n(impr * 0.02, 0.5), clicks, n(impr * 0.05, 0.6), Math.round(clicks * (0.05 + rnd() * 0.15))]);
  }));

sheets['Daily Meta Ads'] = aoa(
  ['Date', 'Campaign name', 'Ad set name', 'Cost', 'Reach', 'Impressions', 'Frequency', 'Post engagements', 'Link clicks', 'ThruPlay actions', 'Mobile app installs', 'Mobile app purchases'],
  (d, out) => CAMPS.Meta.forEach((c, ci) => {
    const impr = n(90000 + ci * 20000, 0.8);
    out.push([iso(d), c, 'AS-' + (ci + 1), n(1200000, 0.7), Math.round(impr * 0.75), impr, Math.round((1.1 + rnd() * 0.6) * 100) / 100, n(impr * 0.04, 0.5), n(impr * 0.008, 0.6), n(impr * 0.06, 0.5), n(120, 0.9), n(40, 1.2)]);
  }));

sheets['Daily TikTok Ads'] = aoa(
  ['Date', 'Campaign name', 'Ad group name', 'Cost', 'Reach', 'Impressions', 'Frequency', 'Clicks', '15-second video views (focused view)', 'Paid likes', 'App installs', 'Purchase events', 'Engagements'],
  (d, out) => CAMPS.TikTok.forEach((c, ci) => {
    const impr = n(60000 + ci * 30000, 0.9);
    out.push([iso(d), c, 'AG-TT-' + (ci + 1), n(800000, 0.8), Math.round(impr * 0.7), impr, Math.round((1.2 + rnd() * 0.5) * 100) / 100, n(impr * 0.015, 0.6), n(impr * 0.08, 0.5), n(impr * 0.005, 0.8), n(180, 0.9), n(25, 1.4), n(impr * 0.09, 0.5)]);
  }));

// LinkedIn Ads: distinct headers (Total Spent) prove the platform expansion.
sheets['Daily LinkedIn Ads'] = aoa(
  ['Date', 'Campaign name', 'Total Spent', 'Impressions', 'Clicks', 'Leads'],
  (d, out) => CAMPS.LinkedIn.forEach(c => {
    const impr = n(12000, 0.8);
    out.push([iso(d), c, n(600000, 0.7), impr, n(impr * 0.006, 0.6), n(9, 1.3)]);
  }));

// YouTube organic: no cost column, only reach/engagement metrics.
sheets['Daily YouTube Organic'] = aoa(
  ['Date', 'Campaign name', 'Views', 'Watch time (hours)', 'Subscribers', 'Likes'],
  (d, out) => CAMPS.YouTube.forEach(c => {
    const views = n(8000, 1.1);
    out.push([iso(d), c, views, n(views * 0.05, 0.6), n(30, 1.4), n(views * 0.03, 0.7)]);
  }));

// GA4: long format, one row per event.
const ga = [['Date', 'Session campaign name', 'Event name', 'Sessions', 'New users', 'Purchases']];
dates.forEach(d => ALL.forEach(c => {
  if (rnd() < 0.35) return;
  ga.push([iso(d), c, 'session_start', n(500, 0.9), n(300, 0.9), n(7, 1.5)]);
}));
sheets['Daily GA4'] = ga;

// Appsflyer: DD/MM/YYYY dates on purpose, to exercise date handling.
const af = [['Date', 'Campaign', 'Sessions ltv days cumulative appsflyer', 'Installs appsflyer', 'Revenue ltv days cumulative appsflyer', 'Count ltv days cumulative appsflyer purchase', 'DAU/MAU activity days appsflyer', 'Unique users 0 days on-period appsflyer', 'Unique users 7 days on-period appsflyer', 'Unique users 28 days on-period appsflyer', 'Total attributions appsflyer', 'Uninstalls ltv days cumulative appsflyer']];
const appCamps = ALL.filter(c => /_App_/.test(c));
dates.forEach(d => appCamps.forEach(c => {
  const installs = n(150, 0.9);
  af.push([dmy(d), c, n(installs * 12, 0.6), installs, n(installs * 22000, 0.8), n(installs * 0.4, 1.0), Math.round((10 + rnd() * 12) * 100) / 100, installs, Math.round(installs * (0.12 + rnd() * 0.06)), Math.round(installs * (0.05 + rnd() * 0.03)), installs, Math.round(installs * (0.1 + rnd() * 0.15))]);
}));
sheets['Daily Appsflyer'] = af;

// Store (commerce): product + category + orders/units/sales; some rows have a
// UTM campaign that joins back to ads, some are unattributed (organic/direct).
const PRODUCTS = [
  ['Starter Pack 10GB', 'Data Plans'], ['Unlimited Monthly', 'Data Plans'],
  ['Prepaid SIM Bundle', 'Hardware'], ['Router 5G Home', 'Hardware'],
  ['Top-up Voucher 50K', 'Vouchers']
];
const shopCamps = ALL.filter(c => /_Shop_|_App_/.test(c));
const store = [['Date', 'UTM Campaign', 'Product', 'Category', 'Orders', 'Units', 'Total Sales']];
dates.forEach(d => PRODUCTS.forEach(p => {
  const camp = rnd() < 0.7 ? shopCamps[Math.floor(rnd() * shopCamps.length)] : '';
  const orders = n(25, 1.2);
  store.push([iso(d), camp, p[0], p[1], orders, Math.round(orders * (1 + rnd())), n(orders * 95000, 0.6)]);
}));
sheets['Store Sales'] = store;

// Campaign grouping.
const grp = [['Campaign', 'Campaign Name']];
ALL.forEach(c => grp.push([/_App_/.test(c) ? 'App growth' : /_Shop_/.test(c) ? 'Shop sales' : /YouTube/.test(c) ? 'Organic' : 'Brand awareness', c]));
sheets['Campaign Grouping'] = grp;

// A friendly README tab so the first thing a buyer sees explains the import.
sheets['READ ME FIRST'] = [
  ['BiutyDash sample data'],
  [''],
  ['This workbook is a working example. Import it into Google Sheets:'],
  ['File menu, Import, Upload, then choose "Insert new sheet(s)".'],
  [''],
  ['Each tab is one data source, shaped the way BiutyDash auto-detects.'],
  ['Install the Apps Script files (see INSTALL.md), open Biuty Dash, Open'],
  ['Dashboard, and it configures itself from these tabs.'],
  [''],
  ['Replace a tab with your own platform export (same headers in row 1) when'],
  ['you are ready to use real data. Delete tabs you do not need.'],
  [''],
  ['Tabs included:'],
  ['Daily Google Ads, Daily Meta Ads, Daily TikTok Ads, Daily LinkedIn Ads,'],
  ['Daily YouTube Organic, Daily GA4, Daily Appsflyer, Store Sales,'],
  ['Campaign Grouping.']
];

const wb = XLSX.utils.book_new();
// READ ME first so it opens on that tab.
const order = ['READ ME FIRST', 'Daily Google Ads', 'Daily Meta Ads', 'Daily TikTok Ads',
  'Daily LinkedIn Ads', 'Daily YouTube Organic', 'Daily GA4', 'Daily Appsflyer',
  'Store Sales', 'Campaign Grouping'];
order.forEach(name => {
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(sheets[name]), name.slice(0, 31));
});

const outPath = path.join(ROOT, 'product', 'BiutyDash-Sample-Data.xlsx');
XLSX.writeFile(wb, outPath);
const kb = Math.round(fs.statSync(outPath).size / 1024);
const totalRows = order.reduce((s, k) => s + sheets[k].length - 1, 0);
console.log('Wrote product/BiutyDash-Sample-Data.xlsx (' + order.length + ' tabs, ' + totalRows + ' data rows, ' + kb + ' KB)');
