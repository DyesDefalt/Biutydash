// Dev-only: runs the real .gs server code in Node with Apps Script stubs,
// feeds it the fixture tabs, asserts the payload, and writes dev/payload.json
// for the browser mock. Usage: node dev/test_dataservice.js
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const {FIXTURE_SHEETS, FIXTURE_EXTRA} = require('./fixtures.js');

// --- Apps Script stubs -------------------------------------------------------
const docProps = {};
function makeSheet(name, tab) {
  return {
    getName: () => name,
    getLastColumn: () => tab.headers.length,
    getLastRow: () => tab.rows.length + 1,
    getRange: (row, col, numRows, numCols) => ({
      getValues: () => {
        if (row === 1) return [tab.headers.slice(col - 1, col - 1 + numCols)];
        return tab.rows.slice(row - 2, row - 2 + numRows)
          .map(r => r.slice(col - 1, col - 1 + numCols));
      }
    }),
    appendRow: row => { tab.rows.push(row); }
  };
}
const sandbox = {
  console,
  SpreadsheetApp: {
    getActiveSpreadsheet: () => ({
      getSheets: () => Object.keys(FIXTURE_SHEETS).map(n => makeSheet(n, FIXTURE_SHEETS[n])),
      getSheetByName: n => FIXTURE_SHEETS[n] ? makeSheet(n, FIXTURE_SHEETS[n]) : null,
      getSpreadsheetTimeZone: () => 'Asia/Jakarta'
    }),
    getUi: () => { throw new Error('UI not available in tests'); }
  },
  PropertiesService: {
    getDocumentProperties: () => ({
      getProperty: k => (k in docProps ? docProps[k] : null),
      setProperty: (k, v) => { docProps[k] = v; },
      setProperties: obj => { Object.assign(docProps, obj); },
      deleteProperty: k => { delete docProps[k]; }
    }),
    getUserProperties: () => ({getProperty: () => null, setProperty: () => {}})
  },
  Utilities: {
    // Honours tz. The previous stub ignored it and formatted in Node local
    // time, which is why the timezone behaviour of normalizeDate_ and
    // appendManualRow had no coverage and one date assertion accepted two
    // different answers.
    formatDate: (date, tz, fmt) => {
      const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit'
      }).formatToParts(date).reduce((o, p) => (o[p.type] = p.value, o), {});
      return parts.year + '-' + parts.month + '-' + parts.day;
    },
    // Interpret the wall-clock date in tz, matching Apps Script.
    parseDate: (s, tz, fmt) => {
      const m = String(s).match(/^(\d{4})-(\d{2})-(\d{2})$/);
      if (!m) return new Date(NaN);
      const guess = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], 12));
      const seen = new Intl.DateTimeFormat('en-CA', {
        timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit'
      }).format(guess);
      const drift = (Date.parse(seen + 'T12:00:00Z') - guess.getTime());
      return new Date(guess.getTime() - drift);
    }
  },
  HtmlService: {}, UrlFetchApp: {}
};
vm.createContext(sandbox);
for (const f of ['ConfigService.gs', 'DataService.gs']) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', f), 'utf8'), sandbox, {filename: f});
}

// --- Assertion helpers -------------------------------------------------------
let failures = 0;
function check(label, cond, detail) {
  if (cond) console.log('  ✓ ' + label);
  else { failures++; console.error('  ✗ ' + label + (detail !== undefined ? ' -- got: ' + JSON.stringify(detail) : '')); }
}
function approx(a, b) { return Math.abs(a - b) < 1e-6; }

// --- 1. Auto-detection -------------------------------------------------------
console.log('\n[1] autoDetectSource');
const detected = {};
for (const name of Object.keys(FIXTURE_SHEETS)) {
  detected[name] = vm.runInContext(`autoDetectSource(${JSON.stringify(name)})`, sandbox);
}
check('Google -> ads/Google', detected.Google.platform === 'Google' && detected.Google.sourceType === 'ads', detected.Google);
check('Meta -> ads/Meta', detected.Meta.platform === 'Meta' && detected.Meta.sourceType === 'ads', detected.Meta);
check('TikTok -> ads/TikTok', detected.TikTok.platform === 'TikTok' && detected.TikTok.sourceType === 'ads', detected.TikTok);
check('GA4 -> web/GA4', detected.GA4.platform === 'GA4' && detected.GA4.sourceType === 'web', detected.GA4);
check('Appsflyer -> mmp/Appsflyer', detected.Appsflyer.platform === 'Appsflyer' && detected.Appsflyer.sourceType === 'mmp', detected.Appsflyer);
check('Grouping detected as grouping sheet', detected.Grouping.isGrouping === true, detected.Grouping);
check('Store -> store type', detected.Store.sourceType === 'store', detected.Store);
check('Store map: product/category/orders/revenue', detected.Store.columnMap.product === 'Product' && detected.Store.columnMap.category === 'Category' && detected.Store.columnMap.orders === 'Orders' && /Total Sales/.test(detected.Store.columnMap.revenue || ''), detected.Store.columnMap);
check('Store map: campaign=UTM Campaign', detected.Store.columnMap.campaign === 'UTM Campaign', detected.Store.columnMap);
check('Google map: views=Video views', detected.Google.columnMap.views === 'Video views', detected.Google.columnMap);
check('Meta map: clicks=Link clicks', detected.Meta.columnMap.clicks === 'Link clicks', detected.Meta.columnMap);
check('Meta map: views=ThruPlay actions', detected.Meta.columnMap.views === 'ThruPlay actions', detected.Meta.columnMap);
check('TikTok map: views=15-second…', detected.TikTok.columnMap.views === '15-second video views (focused view)', detected.TikTok.columnMap);
check('TikTok map: clicks=Clicks (not Clicks (All))', detected.TikTok.columnMap.clicks === 'Clicks', detected.TikTok.columnMap);
check('AF map: purchases=paymentOutcome col', /paymentOutcomeDOB/.test(detected.Appsflyer.columnMap.purchases || ''), detected.Appsflyer.columnMap);
check('AF map: purchases2=sts col', /sts_fulfillment/.test(detected.Appsflyer.columnMap.purchases2 || ''), detected.Appsflyer.columnMap);
check('AF map: unique7 mapped', /Unique users 7/.test(detected.Appsflyer.columnMap.unique7 || ''), detected.Appsflyer.columnMap);
check('GA4 map: campaign=Session campaign name', detected.GA4.columnMap.campaign === 'Session campaign name', detected.GA4.columnMap);
check('GA4 map: event=Event name', detected.GA4.columnMap.event === 'Event name', detected.GA4.columnMap);

// --- 2. Config round-trip (chunked storage) ----------------------------------
console.log('\n[2] ConfigService');
const config = {
  sources: ['Google', 'Meta', 'TikTok', 'GA4', 'Appsflyer', 'Store'].map(name => ({
    name,
    sourceType: detected[name].sourceType,
    platform: detected[name].platform,
    dateFormat: 'auto',
    columnMap: detected[name].columnMap,
    extraMetrics: name === 'TikTok'
      ? [{key: 'paid_likes', label: 'Paid Likes', header: 'Paid likes', format: 'number', agg: 'sum'},
         {key: 'frequency', label: 'Frequency', header: 'Frequency', format: 'ratio', agg: 'avg'}] : [],
    eventFilter: null,
    conversionRouting: true
  })),
  groupingSheet: detected.Grouping.grouping,
  naming: FIXTURE_EXTRA.naming,
  customMetrics: FIXTURE_EXTRA.customMetrics,
  display: FIXTURE_EXTRA.display,
  savedAt: '2026-07-19T00:00:00.000Z'
};
// pad to force >1 chunk
config._padding = 'x'.repeat(9000);
vm.runInContext('saveConfig(' + JSON.stringify(config) + ')', sandbox);
const roundTrip = vm.runInContext('getConfig()', sandbox);
check('config chunked into >1 property', Object.keys(docProps).filter(k => k.startsWith('biutydash_cfg_') && k !== 'biutydash_cfg_meta').length > 1, Object.keys(docProps));
check('config round-trips intact', JSON.stringify(roundTrip) === JSON.stringify(config));
delete config._padding;
vm.runInContext('saveConfig(' + JSON.stringify(config) + ')', sandbox);

// --- 3. getDashboardData -----------------------------------------------------
console.log('\n[3] getDashboardData');
const payload = vm.runInContext('getDashboardData()', sandbox);
const F = FIXTURE_SHEETS;
check('ads rows = google+meta+tiktok', payload.ads.rows.length === F.Google.rows.length + F.Meta.rows.length + F.TikTok.rows.length, payload.meta);
check('mmp rows = AF rows', payload.mmp.rows.length === F.Appsflyer.rows.length, payload.meta);
check('web rows = GA4 rows', payload.web.rows.length === F.GA4.rows.length, payload.meta);
check('store rows = Store rows (incl. unattributed)', payload.store.rows.length === F.Store.rows.length, payload.meta);
const storeObjs = payload.store.rows.map(r => Object.fromEntries(payload.store.cols.map((c, i) => [c, r[i]])));
check('store comma revenue parsed', storeObjs[0].revenue === 1140000, storeObjs[0]);
check('store product string kept', storeObjs[0].product === 'Starter Pack 10GB', storeObjs[0]);
check('unattributed store row kept with empty campaign', storeObjs.some(r => r.campaign === '' && r.orders === 40), storeObjs);
check('groupings = 5 pairs / 2 groups', payload.groupings.length === 5 && payload.meta.groupCount === 2, payload.groupings);

const adsObjs = payload.ads.rows.map(r => Object.fromEntries(payload.ads.cols.map((c, i) => [c, r[i]])));
const mmpObjs = payload.mmp.rows.map(r => Object.fromEntries(payload.mmp.cols.map((c, i) => [c, r[i]])));

const metaRow = adsObjs.find(r => r.platform === 'Meta');
// Exact now that the formatDate stub honours the spreadsheet timezone; this
// used to accept either day to paper over the stub formatting in Node local time.
check('Meta Date object -> ISO', metaRow.date === '2026-06-01', metaRow.date);
check('ads rows carry their source sheet', adsObjs.every(r => !!r.sheet), adsObjs[0]);
const ttRow = adsObjs.find(r => r.platform === 'TikTok' && r.date === '2026-06-01');
check('TikTok comma cost "125,000" -> 125000', ttRow.cost === 125000, ttRow.cost);
check('TikTok comma views "3,500" -> 3500', ttRow.views === 3500, ttRow.views);
check('TikTok extra metric paid_likes -> 50', ttRow.paid_likes === 50, ttRow);
const afRow = mmpObjs[0];
check('AF dd/mm/yyyy "01/06/2026" -> 2026-06-01', afRow.date === '2026-06-01', afRow.date);
check('AF "1,548" sessions -> 1548', afRow.sessions === 1548, afRow.sessions);
check('AF "12.31%" dauMau -> 12.31', approx(afRow.dauMau, 12.31), afRow.dauMau);
check('AF "-" dauMau -> 0', mmpObjs[2].dauMau === 0, mmpObjs[2].dauMau);
// The old "AF blank cost -> 0" check here was tautological: cost is not an mmp
// role, so afRow.cost is always undefined and the check could never fail.
check('mmp payload has no ads-only cost column', payload.mmp.cols.indexOf('cost') === -1, payload.mmp.cols);

// --- 3b. parseNum_ / normalizeDate_ directly ----------------------------------
// Currency and separator handling had no direct coverage, so "$1,200" silently
// reading as 0 went unnoticed.
console.log('\n[3b] parseNum_ + normalizeDate_');
const pn = s => vm.runInContext('parseNum_(' + JSON.stringify(s) + ')', sandbox);
check('parseNum_ "$1,200" -> 1200', pn('$1,200') === 1200, pn('$1,200'));
check('parseNum_ "Rp 1.500.000" -> 1500000', pn('Rp 1.500.000') === 1500000, pn('Rp 1.500.000'));
check('parseNum_ "1.234,56" (EU) -> 1234.56', approx(pn('1.234,56'), 1234.56), pn('1.234,56'));
check('parseNum_ "1,234.56" (US) -> 1234.56', approx(pn('1,234.56'), 1234.56), pn('1,234.56'));
check('parseNum_ "1,5" -> 1.5 (not 15)', approx(pn('1,5'), 1.5), pn('1,5'));
check('parseNum_ "125,000" -> 125000', pn('125,000') === 125000, pn('125,000'));
check('parseNum_ "(1,200)" -> -1200', pn('(1,200)') === -1200, pn('(1,200)'));
check('parseNum_ "1200 USD" -> 1200', pn('1200 USD') === 1200, pn('1200 USD'));
check('parseNum_ "12.31%" -> 12.31', approx(pn('12.31%'), 12.31), pn('12.31%'));
check('parseNum_ "-" -> 0', pn('-') === 0, pn('-'));
check('parseNum_ "n/a" -> 0', pn('n/a') === 0, pn('n/a'));

const nd = (v, dayFirst) =>
  vm.runInContext('normalizeDate_(' + JSON.stringify(v) + ', "Asia/Jakarta", ' + !!dayFirst + ')', sandbox);
check('normalizeDate_ trailing time "01/06/2026 00:00" -> 2026-06-01', nd('01/06/2026 00:00', true) === '2026-06-01', nd('01/06/2026 00:00', true));
check('normalizeDate_ ISO with time -> date only', nd('2026-06-01T09:30:00Z') === '2026-06-01', nd('2026-06-01T09:30:00Z'));
check('normalizeDate_ rejects impossible 2026-13-45', nd('2026-13-45') === '', nd('2026-13-45'));
check('normalizeDate_ rejects 2026-02-30', nd('2026-02-30') === '', nd('2026-02-30'));
check('normalizeDate_ two-digit year 98 -> 1998', nd('01/02/98', true) === '1998-02-01', nd('01/02/98', true));
check('normalizeDate_ two-digit year 26 -> 2026', nd('01/02/26', true) === '2026-02-01', nd('01/02/26', true));

// --- 3c. Detection must not route ads exports to breakdown --------------------
// A "Campaign state" or "Network" column used to make a whole ads tab a
// breakdown, which drops its spend out of every KPI.
console.log('\n[3c] autoDetectSource does not swallow ads tabs');
const det = headers => vm.runInContext('detectPlatform_(' + JSON.stringify(headers) + ')', sandbox);
check('Google export with "Campaign state" stays ads',
  det(['Date', 'Campaign name', 'Campaign state', 'Cost', 'Impressions', 'Clicks', 'Conversions']).sourceType === 'ads',
  det(['Date', 'Campaign name', 'Campaign state', 'Cost', 'Impressions', 'Clicks', 'Conversions']));
check('Meta export with "Ad name" + ad set stays ads',
  det(['Date', 'Campaign name', 'Ad Set Name', 'Ad name', 'Amount spent', 'Impressions', 'Link clicks']).sourceType === 'ads',
  det(['Date', 'Campaign name', 'Ad Set Name', 'Ad name', 'Amount spent', 'Impressions', 'Link clicks']));
check('real Age breakdown still detected as breakdown',
  det(['Date', 'Campaign name', 'Age', 'Cost', 'Impressions', 'Clicks', 'Conversions']).sourceType === 'breakdown',
  det(['Date', 'Campaign name', 'Age', 'Cost', 'Impressions', 'Clicks', 'Conversions']));
check('real Region breakdown detected as geo',
  det(['Date', 'Campaign name', 'Region', 'Cost', 'Impressions', 'Clicks', 'Conversions']).breakdownKind === 'geo',
  det(['Date', 'Campaign name', 'Region', 'Cost', 'Impressions', 'Clicks', 'Conversions']));
// Indonesian headers: the product's main market reports in Bahasa Indonesia and
// those tabs used to fall through to the "other" kind with no section to render.
check('Indonesian "Jenis Kelamin" detects as gender',
  det(['Tanggal', 'Campaign name', 'Jenis Kelamin', 'Cost', 'Impressions', 'Clicks']).breakdownKind === 'gender',
  det(['Tanggal', 'Campaign name', 'Jenis Kelamin', 'Cost', 'Impressions', 'Clicks']));
check('Indonesian "Provinsi" detects as geo',
  det(['Tanggal', 'Campaign name', 'Provinsi', 'Cost', 'Impressions', 'Clicks']).breakdownKind === 'geo');
check('bare "Platform" detects as the platform kind',
  det(['Date', 'Campaign name', 'Platform', 'Cost', 'Impressions', 'Clicks']).breakdownKind === 'platform',
  det(['Date', 'Campaign name', 'Platform', 'Cost', 'Impressions', 'Clicks']));

// --- 3c-bis. Bundled province map resolves the names exports actually use -----
// The province set used to be a pre-2000 vintage: Banten was stored as
// "PROBANTEN" with no alias, so a workbook reporting Banten never shaded it.
console.log('\n[3c-bis] geo_data.html province matching');
const geoSrc = fs.readFileSync(path.join(__dirname, '..', 'geo_data.html'), 'utf8');
const BD_GEO = JSON.parse(geoSrc.match(/window\.BD_GEO = (\{[\s\S]*\});\s*<\/script>/)[1]);
// Mirrors geoNorm + geoIndex in dashboard.html.
const geoNorm = x => String(x || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/[^a-z0-9]+/g, ' ').trim();
const geoIdx = {};
BD_GEO.idn.features.forEach(f => {
  const p = f.properties;
  [p.name, p.iso, p.iso2, p.iso3].concat(p.aliases || [])
    .forEach(a => { if (a) geoIdx[geoNorm(a)] = f; });
});
check('province set covers the 33 provinces with polygons',
  BD_GEO.idn.features.length === 33, BD_GEO.idn.features.length);
check('world set left untouched (180 countries)',
  BD_GEO.world.features.length === 180, BD_GEO.world.features.length);
// The English spellings a Meta Indonesian regional export uses.
[['Jakarta', 'DKI Jakarta'], ['East Java', 'Jawa Timur'], ['Banten', 'Banten'],
 ['West Java', 'Jawa Barat'], ['Central Java', 'Jawa Tengah'], ['North Sumatra', 'Sumatera Utara'],
 ['Riau Islands', 'Kepulauan Riau'], ['West Sulawesi', 'Sulawesi Barat'],
 ['Yogyakarta', 'Yogyakarta'], ['West Papua', 'Papua Barat']].forEach(([input, expect]) => {
  const f = geoIdx[geoNorm(input)];
  check('geo alias "' + input + '" resolves to ' + expect,
    !!f && f.properties.name === expect, f && f.properties.name);
});
// Provinces created by splitting a parent are deliberately NOT aliased: shading
// the parent would attribute the data to a region the export never named.
['Kalimantan Utara', 'Papua Tengah', 'Papua Selatan', 'Papua Pegunungan', 'Papua Barat Daya']
  .forEach(n => {
    check('split-created province "' + n + '" stays table-only', !geoIdx[geoNorm(n)],
      geoIdx[geoNorm(n)] && geoIdx[geoNorm(n)].properties.name);
  });
check('every province carries a centroid',
  BD_GEO.idn.features.every(f => Array.isArray(f.properties.centroid) &&
    f.properties.centroid.length === 2 && isFinite(f.properties.centroid[0])));
// A centroid outside Indonesia's bounding box means the ring maths is wrong.
// Meta writes Indonesian regions in English with administrative qualifiers.
// These are the exact spellings a real regional export uses, run through the
// real geoIndex/geoLookup lifted out of dashboard.html.
(function () {
  const dashSrc = fs.readFileSync(path.join(__dirname, '..', 'dashboard.html'), 'utf8');
  function fn(name) {
    const i = dashSrc.indexOf('function ' + name + '(');
    if (i < 0) throw new Error('missing ' + name);
    let depth = 0;
    for (let k = dashSrc.indexOf('{', i); k < dashSrc.length; k++) {
      if (dashSrc[k] === '{') depth++;
      else if (dashSrc[k] === '}' && --depth === 0) return dashSrc.slice(i, k + 1);
    }
    throw new Error('unbalanced ' + name);
  }
  const geoCtx = {console};
  vm.createContext(geoCtx);
  vm.runInContext([dashSrc.match(/var GEO_QUALIFIER_RE = [^\n]+/)[0],
    fn('geoNorm'), fn('geoNormQual'), fn('geoNormIsle'), fn('geoIndex'), fn('geoLookup')].join('\n'), geoCtx);
  geoCtx.FC = BD_GEO.idn;
  geoCtx.IDX = vm.runInContext('geoIndex(FC)', geoCtx);
  const look = n => { geoCtx.N = n; const f = vm.runInContext('geoLookup(IDX, N)', geoCtx); return f && f.properties.name; };
  [['Special Region of Yogyakarta', 'Yogyakarta'],
   ['Papua (province)', 'Papua'],
   ['Bangka–Belitung Islands', 'Bangka-Belitung'],   // en dash, as exported
   ['Jakarta', 'DKI Jakarta'],
   ['North Sumatra', 'Sumatera Utara']].forEach(([input, expect]) => {
    check('geo qualifier "' + input + '" resolves to ' + expect, look(input) === expect, look(input));
  });
  // The one that must not go wrong: stripping "Islands" would make this Riau,
  // a different province, so the tiers have to resolve it before that point.
  check('"Riau Islands Province" resolves to Kepulauan Riau, not Riau',
    look('Riau Islands Province') === 'Kepulauan Riau', look('Riau Islands Province'));
  check('plain "Riau" still resolves to Riau', look('Riau') === 'Riau', look('Riau'));
  check('a split-created province stays unmatched through every tier',
    look('North Kalimantan') === null || look('North Kalimantan') === undefined,
    look('North Kalimantan'));
  check('"Unknown" never matches a province', !look('Unknown'), look('Unknown'));
})();

check('centroids fall inside Indonesia',
  BD_GEO.idn.features.every(f => {
    const [lon, lat] = f.properties.centroid;
    return lon > 94 && lon < 142 && lat > -12 && lat < 7;
  }), BD_GEO.idn.features.filter(f => {
    const [lon, lat] = f.properties.centroid;
    return !(lon > 94 && lon < 142 && lat > -12 && lat < 7);
  }).map(f => f.properties.name + ' ' + f.properties.centroid));

// --- 3c-ter. Meta lead-gen metrics and campaign naming ------------------------
// A lead-gen export names neither its result nor its separator the way the
// defaults assumed: results sit in "Website leads"/"Website contacts"/"Messaging
// conversations started", and campaigns read "Brand Leads - Core Scaling -
// Jul2026". The dashboard reported zero conversions and classified every
// campaign as goal Other.
console.log('\n[3c-ter] lead-gen metrics and naming');
const META_ADS = ['Day', 'Campaign name', 'Ad set name', 'Ad name', 'Currency',
  'Amount spent (IDR)', 'Reach', 'Impressions', 'Frequency', 'Post engagements',
  'Link clicks', 'Landing page views', 'Website leads', 'Website contacts',
  'Messaging conversations started'];
const adsMap = vm.runInContext('detectColumnMap_(' + JSON.stringify(META_ADS) + ', "ads")', sandbox);
check('ads: currency-suffixed spend maps', adsMap.cost === 'Amount spent (IDR)', adsMap.cost);
check('ads: reach maps', adsMap.reach === 'Reach', adsMap.reach);
check('ads: landing page views map', adsMap.landingViews === 'Landing page views', adsMap.landingViews);
check('ads: the three result columns map to conversions 1/2/3',
  adsMap.conversions === 'Website leads' && adsMap.conversions2 === 'Website contacts' &&
  adsMap.conversions3 === 'Messaging conversations started',
  [adsMap.conversions, adsMap.conversions2, adsMap.conversions3]);
// Frequency must never become a role: it is impressions/reach and summing it is
// meaningless. The client derives it instead.
check('ads: frequency is deliberately not a role',
  vm.runInContext('SOURCE_ROLES.ads.indexOf("frequency")', sandbox) === -1);

const detectDelim = names => vm.runInContext('detectDelimiter_', sandbox)(names);
const REAL_NAMES = ['Skylar Leads - Core Scaling - Jul2026', 'Skylar_Traffic_2026 - Jul2026',
  'Skylar Whatsapp Leads - Core Scaling - Jul2026', 'Skylar Leads - Retargeting - Jul2026',
  'Skylar Leads Contact - Core Scaling - Jul2026', 'Skylar Leads Contact - Retargeting - Jul2026',
  'Skylar_Hiring'];
check('delimiter detected as " - " despite an underscore in two names',
  detectDelim(REAL_NAMES) === ' - ', JSON.stringify(detectDelim(REAL_NAMES)));
check('an underscore convention still detects as "_"',
  detectDelim(['2026_Brand_Shop_Meta_Feed_Purchase', '2026_Brand_App_Google_UAC_Install',
               '2026_Brand_Shop_TikTok_InFeed_Clicks']) === '_');
check('a single name is not enough to guess a delimiter',
  detectDelim(['Only - One']) === '_');
// The bare hyphen must not win over " - ": splitting on it would cut the tokens
// mid-phrase and leave trailing spaces.
check('multi-character separators beat the bare hyphen',
  detectDelim(['Alpha - Beta', 'Gamma - Delta', 'Epsilon - Zeta']) === ' - ');

const goalRules = vm.runInContext('defaultGoalRules()', sandbox);
function goalFor(n) {
  for (const r of goalRules) { if (new RegExp(r.pattern, 'i').test(n)) return r.goal; }
  return 'Other';
}
check('lead campaigns classify as Lead', goalFor('Skylar Leads - Core Scaling - Jul2026') === 'Lead',
  goalFor('Skylar Leads - Core Scaling - Jul2026'));
check('traffic campaigns classify as Clicks', goalFor('Skylar_Traffic_2026 - Jul2026') === 'Clicks');
check('hiring campaigns classify as Hiring', goalFor('Skylar_Hiring') === 'Hiring');
check('purchase still wins over lead when both appear',
  goalFor('2026_Shop_Purchase_Lead_Retarget') === 'Purchase');
check('no real campaign name falls through to Other',
  REAL_NAMES.every(n => goalFor(n) !== 'Other'), REAL_NAMES.filter(n => goalFor(n) === 'Other'));

// --- 3d. One tab, several dimensions -----------------------------------------
// A tab carrying Age and Gender, or Platform and Placement, used to lose its
// second dimension: detection returned only the first match and dedupeSources_
// collapsed a second mapping of the same tab.
console.log('\n[3d] a tab with two dimensions becomes one source per dimension');
const META = ['Currency', 'Amount spent (IDR)', 'Reach', 'Impressions', 'Frequency',
  'Post engagements', 'Link clicks', 'Website leads', 'Website contacts',
  'Messaging conversations started'];
const metaTab = extra => ['Day', 'Campaign name', 'Ad set name', 'Ad name'].concat(extra).concat(META);
function srcOf(name, headers) {
  const d = vm.runInContext('detectPlatform_(' + JSON.stringify(headers) + ')', sandbox);
  return {
    name, sourceType: d.sourceType, platform: d.platform, breakdownKind: d.breakdownKind || null,
    columnMap: vm.runInContext('detectColumnMap_(' + JSON.stringify(headers) + ',' +
      JSON.stringify(d.sourceType) + ')', sandbox),
    headers
  };
}
const split = list => vm.runInContext('splitMultiDimSources_', sandbox)(list);

const wb = [
  srcOf('Daily', metaTab([])),
  srcOf('Platform', metaTab(['Platform', 'Placement'])),
  srcOf('Region', metaTab(['Region'])),
  srcOf('Demographics', metaTab(['Age', 'Gender']))
];
check('every Meta breakdown tab first reads as an ads tab',
  wb.every(s => s.sourceType === 'ads'), wb.map(s => s.sourceType));
const wbOut = split(wb);
const wbAds = wbOut.filter(s => s.sourceType === 'ads');
const wbBd = wbOut.filter(s => s.sourceType === 'breakdown');
// The defect this guards: four ads sources over the same spend counted it 4x.
check('only the campaign-level tab stays ads',
  wbAds.length === 1 && wbAds[0].name === 'Daily', wbAds.map(s => s.name));
check('segmented tabs become breakdown sources',
  wbBd.length === 4, wbBd.map(s => s.name + ':' + s.breakdownKind));
check('age and gender both survive from one tab',
  ['age', 'gender'].every(k => wbBd.some(s => s.name === 'Demographics' && s.breakdownKind === k)),
  wbBd.filter(s => s.name === 'Demographics').map(s => s.breakdownKind));
const wbPlace = wbBd.filter(s => s.breakdownKind === 'placement')[0];
check('placement nests under platform via subDimension',
  wbPlace && wbPlace.columnMap.dimension === 'Placement' && wbPlace.columnMap.subDimension === 'Platform',
  wbPlace && wbPlace.columnMap);
check('lead-gen result columns map to all three conversion roles',
  wbPlace && wbPlace.columnMap.conversions === 'Website leads' &&
  wbPlace.columnMap.conversions2 === 'Website contacts' &&
  wbPlace.columnMap.conversions3 === 'Messaging conversations started');
check('currency-suffixed spend header maps to cost',
  wbPlace && wbPlace.columnMap.cost === 'Amount spent (IDR)', wbPlace && wbPlace.columnMap.cost);
check('reach and engagements map on a breakdown source',
  wbPlace && wbPlace.columnMap.reach === 'Reach' && wbPlace.columnMap.engagements === 'Post engagements');

// The rewrite runs again on every load over a saved config, so it has to be a
// no-op the second time. Checking only the single-segment case meant an
// age-and-gender tab was re-split into four sources on each load, two of which
// dedupe then rejected as duplicates and reported as an error to the buyer.
const twice = split(wbOut.map(s => Object.assign({}, s)));
check('splitting an already-split config changes nothing',
  twice.length === wbOut.length &&
  twice.every((s, i) => s.name === wbOut[i].name && s.sourceType === wbOut[i].sourceType &&
                        s.breakdownKind === wbOut[i].breakdownKind &&
                        s.columnMap.dimension === wbOut[i].columnMap.dimension),
  twice.map(s => s.name + ':' + s.breakdownKind + ':' + s.columnMap.dimension));
// With no clean campaign-level tab there is nothing to carry the KPIs, so the
// segmented tabs stay as ads rather than leaving the dashboard with no numbers.
const noClean = split([srcOf('Region', metaTab(['Region']))]);
check('no clean ads tab: segmented tab stays ads',
  noClean.length === 1 && noClean[0].sourceType === 'ads', noClean.map(s => s.sourceType));

// dedupeSources_ keys on the dimension now, so two mappings of one tab coexist.
const dedupe = vm.runInContext('dedupeSources_', sandbox);
const dupErrs = [];
const twoDims = dedupe([
  {name: 'Demographics', sourceType: 'breakdown', breakdownKind: 'age', columnMap: {dimension: 'Age'}},
  {name: 'Demographics', sourceType: 'breakdown', breakdownKind: 'gender', columnMap: {dimension: 'Gender'}}
], dupErrs);
check('two dimensions of one tab both survive dedupe',
  twoDims.length === 2 && dupErrs.length === 0, dupErrs);
const sameErrs = [];
const sameDim = dedupe([
  {name: 'Demographics', sourceType: 'breakdown', breakdownKind: 'age', columnMap: {dimension: 'Age'}},
  {name: 'Demographics', sourceType: 'breakdown', breakdownKind: 'age', columnMap: {dimension: 'Age'}}
], sameErrs);
check('a genuine duplicate is still dropped with an error',
  sameDim.length === 1 && sameErrs.length === 1, sameErrs);
// The re-split above must also survive dedupe cleanly: the symptom a buyer saw
// was a "configured more than once" notice on every single load.
const twiceErrs = [];
dedupe(twice, twiceErrs);
check('a re-split config raises no duplicate errors', twiceErrs.length === 0, twiceErrs);

const gTotalCost = F.Google.rows.reduce((s, r) => s + r[3], 0);
const adsGoogleCost = adsObjs.filter(r => r.platform === 'Google').reduce((s, r) => s + r.cost, 0);
check('Google cost sum matches (' + gTotalCost + ')', approx(adsGoogleCost, gTotalCost), adsGoogleCost);

// --- 4. Zero-config auto-configuration ----------------------------------------
console.log('\n[4] auto-configure with no saved config');
for (const k of Object.keys(docProps)) delete docProps[k];
const autoPayload = vm.runInContext('getDashboardData()', sandbox);
const autoCfg = autoPayload.config || {};
check('auto-config created 6 sources incl. store', (autoCfg.sources || []).length === 6 && autoCfg.sources.some(s => s.sourceType === 'store'), autoCfg.sources && autoCfg.sources.map(s => s.name + ':' + s.sourceType));
check('auto-config found grouping sheet', !!(autoCfg.groupingSheet && autoCfg.groupingSheet.name === 'Grouping'), autoCfg.groupingSheet);
check('auto-config flagged', autoCfg.autoConfigured === true);
check('auto-config loads ads rows', autoPayload.ads.rows.length === payload.ads.rows.length, autoPayload.meta);
check('auto-config persisted for the sidebar', !!docProps['biutydash_cfg_meta']);
// restore full fixture config for payload.json
vm.runInContext('saveConfig(' + JSON.stringify(config) + ')', sandbox);

// --- 4b. Duplicate sources and summary rows -----------------------------------
// The same tab configured twice used to double every total it fed, and export
// "Total" rows were summed into the account KPIs as if they were campaigns.
console.log('\n[4b] duplicate sources + summary rows');
const dupeCfg = JSON.parse(JSON.stringify(config));
dupeCfg.sources.push(JSON.parse(JSON.stringify(dupeCfg.sources.find(s => s.name === 'Google'))));
vm.runInContext('saveConfig(' + JSON.stringify(dupeCfg) + ')', sandbox);
const dupePayload = vm.runInContext('getDashboardData()', sandbox);
check('duplicate source does not double the rows',
  dupePayload.ads.rows.length === payload.ads.rows.length,
  {withDupe: dupePayload.ads.rows.length, expected: payload.ads.rows.length});
check('duplicate source is reported in meta.errors',
  dupePayload.meta.errors.some(e => /configured more than once/i.test(e)), dupePayload.meta.errors);

// A Google-style export ending in a total row.
FIXTURE_SHEETS['TotalsTab'] = {
  headers: ['Date', 'Campaign name', 'Ad group name', 'Cost', 'Impressions', 'Clicks', 'Conversions'],
  rows: [
    ['2026-06-01', 'Real Campaign', 'AG-1', 1000, 100, 10, 1],
    ['2026-06-01', 'Total Rewards Q3', 'AG-2', 500, 50, 5, 1],
    ['2026-06-02', ' Total: campaigns', '', 1500, 150, 15, 2],
    ['2026-06-02', 'Grand total', '', 1500, 150, 15, 2]
  ]
};
const totalsCfg = JSON.parse(JSON.stringify(config));
totalsCfg.sources = [{
  name: 'TotalsTab', sourceType: 'ads', platform: 'Google', dateFormat: 'auto',
  columnMap: {date: 'Date', campaign: 'Campaign name', adset: 'Ad group name',
              cost: 'Cost', impressions: 'Impressions', clicks: 'Clicks', conversions: 'Conversions'},
  extraMetrics: [], eventFilter: null, conversionRouting: true
}];
vm.runInContext('saveConfig(' + JSON.stringify(totalsCfg) + ')', sandbox);
const totalsPayload = vm.runInContext('getDashboardData()', sandbox);
const totalsCost = totalsPayload.ads.rows.reduce(
  (s, r) => s + r[totalsPayload.ads.cols.indexOf('cost')], 0);
check('summary rows excluded from totals', totalsCost === 1500, totalsCost);
check('a campaign merely starting with "Total" is kept',
  totalsPayload.ads.rows.some(r => r[totalsPayload.ads.cols.indexOf('campaign')] === 'Total Rewards Q3'),
  totalsPayload.ads.rows.map(r => r[totalsPayload.ads.cols.indexOf('campaign')]));
check('skipped summary rows are reported',
  totalsPayload.meta.errors.some(e => /summary\/total row/i.test(e)), totalsPayload.meta.errors);
delete FIXTURE_SHEETS['TotalsTab'];
vm.runInContext('saveConfig(' + JSON.stringify(config) + ')', sandbox);

// --- 5. Shared client library (js_shared.html) ---------------------------------
console.log('\n[5] js_shared BD helpers');
const sharedSrc = fs.readFileSync(path.join(__dirname, '..', 'js_shared.html'), 'utf8')
  .replace(/<\/?script>/g, '');
const sharedBox = {window: {}, console};
vm.createContext(sharedBox);
vm.runInContext('var BD; ' + sharedSrc + '; this.BD = BD;', sharedBox, {filename: 'js_shared'});
const BD = sharedBox.BD;
check('detectAgg: Frequency -> avg', BD.detectAgg('Frequency') === 'avg');
check('detectAgg: DAU/MAU -> avg', BD.detectAgg('DAU/MAU activity days appsflyer') === 'avg');
check('detectAgg: CTR % -> avg', BD.detectAgg('CTR (%)') === 'avg');
check('detectAgg: Unique users 7 days -> unique', BD.detectAgg('Unique users 7 days on-period appsflyer') === 'unique');
check('detectAgg: Clicks -> sum', BD.detectAgg('Clicks') === 'sum');
check('detectAgg: Cost -> sum', BD.detectAgg('Cost') === 'sum');
// The CTR trap: ratios recomputed from summed components, never averaged.
// Campaign A: 1000 impr / 100 clicks. Campaign B: 100 impr / 50 clicks.
const trap = BD.parseFormula('clicks/impressions*100');
check('CTR trap: weighted 13.64%, not 30%',
  Math.abs(trap.eval({clicks: 150, impressions: 1100}) - 13.6363636) < 0.001,
  trap.eval({clicks: 150, impressions: 1100}));
check('formula division by zero -> 0', trap.eval({clicks: 5, impressions: 0}) === 0);
check('verticals: 11 presets incl. ecommerce/app/marketplace/b2b',
  !!(BD.VERTICALS.ecommerce && BD.VERTICALS.app && BD.VERTICALS.marketplace && BD.VERTICALS.b2b &&
     BD.VERTICALS.socialcommerce && BD.VERTICALS.creator && Object.keys(BD.VERTICALS).length === 11),
  Object.keys(BD.VERTICALS));
check('vertical leadgen relabels purchases', /lead/i.test(BD.VERTICALS.leadgen.labels.web_purchases || ''), BD.VERTICALS.leadgen.labels);
check('every vertical has a breakdown spec',
  Object.keys(BD.VERTICALS).every(function(k) { var b = BD.VERTICALS[k].breakdown; return b && b.dim && b.metric; }),
  Object.keys(BD.VERTICALS).filter(function(k) { return !BD.VERTICALS[k].breakdown; }));
check('recommendVertical: products + marketplace -> marketplace', BD.recommendVertical({sell: 'products', where: 'marketplace'}) === 'marketplace');
check('recommendVertical: leads -> b2b', BD.recommendVertical({sell: 'leads'}) === 'b2b');
check('recommendVertical: chat -> socialcommerce', BD.recommendVertical({sell: 'products', where: 'chat'}) === 'socialcommerce');
check('recommendVertical: hasApp -> app', BD.recommendVertical({hasApp: true}) === 'app');
check('recommendVertical: empty -> custom', BD.recommendVertical({}) === 'custom');

// --- 5b. AI response parsing (Code.gs parseModelResponse_) ---------------------
console.log('\n[5b] Code.gs parseModelResponse_ (plain JSON + SSE stream)');
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'Code.gs'), 'utf8'), sandbox, {filename: 'Code.gs'});
const plainJson = JSON.stringify({choices: [{message: {content: 'hello world'}}]});
check('parse plain JSON body', vm.runInContext('parseModelResponse_(' + JSON.stringify(plainJson) + ')', sandbox) === 'hello world');
const sse = 'data: {"choices":[{"delta":{"content":"Hel"}}]}\n\n' +
  'data: {"choices":[{"delta":{"content":"lo"}}]}\n\n' +
  'data: {"choices":[{"delta":{"content":" AI"}}]}\n\n' + 'data: [DONE]\n\n';
check('parse SSE stream body -> concatenated', vm.runInContext('parseModelResponse_(' + JSON.stringify(sse) + ')', sandbox) === 'Hello AI');
// Concatenated NDJSON with no "data:" prefix (auto-router providers do this).
const ndjson = '{"choices":[{"delta":{"content":"Hel"}}]}\n{"choices":[{"delta":{"content":"lo"}}]}\n{"choices":[{"delta":{"content":"!"}}]}';
check('parse NDJSON stream (no data: prefix)', vm.runInContext('parseModelResponse_(' + JSON.stringify(ndjson) + ')', sandbox) === 'Hello!');
// Single JSON object followed by trailing text: the "Unexpected non-whitespace
// character after JSON" case. Must still return the content, never throw.
const trailing = '{"choices":[{"message":{"content":"final answer"}}]}\n[DONE]';
check('parse JSON + trailing junk (no throw)', vm.runInContext('parseModelResponse_(' + JSON.stringify(trailing) + ')', sandbox) === 'final answer');
check('parse garbage -> null', vm.runInContext('parseModelResponse_("not json and not sse")', sandbox) === null);

// --- 6. License module (fail-open) ---------------------------------------------
// --- 5b. Manual data entry (appendManualRow / getRecentRows) -----------------
console.log('\n[5c] manual data entry');
const adsSrc = (config.sources || []).find(s => (s.sourceType || 'ads') === 'ads' && s.columnMap && s.columnMap.date && s.columnMap.campaign);
check('fixture has an eligible ads source', !!adsSrc, (config.sources || []).map(s => s.name + ':' + s.sourceType));
if (adsSrc) {
  const tab = FIXTURE_SHEETS[adsSrc.name];
  const before = tab.rows.length;
  const res = vm.runInContext('appendManualRow(' + JSON.stringify({
    sheetName: adsSrc.name, date: '2026-06-03', campaign: 'Manual Entry Test',
    impressions: 111, clicks: 9, cost: 5000
  }) + ')', sandbox);
  check('appendManualRow: ok result', res && res.ok === true, res);
  check('appendManualRow: row appended', tab.rows.length === before + 1, {before, after: tab.rows.length});
  const appended = tab.rows[tab.rows.length - 1];
  check('appendManualRow: campaign lands in the mapped column',
    appended[tab.headers.indexOf(adsSrc.columnMap.campaign)] === 'Manual Entry Test', appended);
  check('appendManualRow: full-width row', appended.length === tab.headers.length,
    {row: appended.length, headers: tab.headers.length});
  const recent = vm.runInContext('getRecentRows(' + JSON.stringify(adsSrc.name) + ', 5)', sandbox);
  check('getRecentRows: ok + newest first',
    recent && recent.ok === true && recent.rows.length > 0 &&
    String(recent.rows[0][tab.headers.indexOf(adsSrc.columnMap.campaign)]) === 'Manual Entry Test',
    recent && recent.rows && recent.rows[0]);
  tab.rows.pop(); // keep payload.json deterministic
  const badDate = vm.runInContext('appendManualRow(' + JSON.stringify({
    sheetName: adsSrc.name, date: '03/06/2026', campaign: 'x', clicks: 1
  }) + ')', sandbox);
  check('appendManualRow: non-ISO date rejected', badDate && badDate.ok === false, badDate);
}
const badSheet = vm.runInContext('appendManualRow({sheetName: "NoSuchTab", date: "2026-06-03", campaign: "x", clicks: 1})', sandbox);
check('appendManualRow: unknown sheet rejected', badSheet && badSheet.ok === false, badSheet);
const webSrc = (config.sources || []).find(s => s.sourceType === 'web');
if (webSrc) {
  const nonAds = vm.runInContext('appendManualRow(' + JSON.stringify({
    sheetName: webSrc.name, date: '2026-06-03', campaign: 'x', clicks: 1
  }) + ')', sandbox);
  check('appendManualRow: non-ads source rejected', nonAds && nonAds.ok === false, nonAds);
}

console.log('\n[6] License.gs');
sandbox.UrlFetchApp = {fetch: () => { throw new Error('network down'); }};
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'License.gs'), 'utf8'), sandbox, {filename: 'License.gs'});
check('license skipped when no product id', vm.runInContext('checkLicense()', sandbox).skipped === true);
vm.runInContext('GUMROAD_PRODUCT_ID = "test_prod"', sandbox);
check('license without key -> not ok', vm.runInContext('checkLicense()', sandbox).ok === false);
check('license verify fails open on network error', vm.runInContext('verifyLicenseKey("abc")', sandbox).ok === true);

fs.writeFileSync(path.join(__dirname, 'payload.json'), JSON.stringify(payload, null, 1));
console.log('\nWrote dev/payload.json (' + payload.ads.rows.length + ' ads / ' + payload.mmp.rows.length + ' mmp / ' + payload.web.rows.length + ' web rows)');

if (failures) { console.error('\n' + failures + ' FAILURE(S)'); process.exit(1); }
console.log('All checks passed.');
