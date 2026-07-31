// Databridge Dash - demo data generator.
// Creates "Demo ..." tabs with 60 days of realistic, deterministic sample data
// (seeded RNG, so screenshots are reproducible) and points the dashboard
// config at them. Lets a new buyer see a working dashboard in one click.

var DEMO_DAYS = 60;
var DEMO_PREFIX = 'Demo ';

function insertDemoData() {
  var ui = SpreadsheetApp.getUi();
  var answer = ui.alert('Insert demo data',
    'This adds 7 "Demo" tabs with sample data and points the dashboard at them. ' +
    'Your own tabs are not touched. You can delete the Demo tabs any time. Continue?',
    ui.ButtonSet.OK_CANCEL);
  if (answer !== ui.Button.OK) return;
  buildDemoTabs_();
  ui.alert('Demo data ready', 'Open Databridge Dash > Open Dashboard to see it. ' +
    'Reconfigure your own tabs from the sidebar whenever you are ready.', ui.ButtonSet.OK);
}

// Deterministic RNG so every install produces identical demo numbers.
function mulberry32_(seed) {
  var a = seed >>> 0;
  return function() {
    a = (a + 0x6D2B79F5) >>> 0;
    var t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function buildDemoTabs_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var rnd = mulberry32_(20260101);
  var today = new Date();
  var dates = [];
  for (var i = DEMO_DAYS - 1; i >= 0; i--) {
    dates.push(new Date(today.getTime() - i * 86400000));
  }
  function iso(d) { return Utilities.formatDate(d, ss.getSpreadsheetTimeZone(), 'yyyy-MM-dd'); }
  function dmy(d) { return Utilities.formatDate(d, ss.getSpreadsheetTimeZone(), 'dd/MM/yyyy'); }
  function n(base, spread) { return Math.round(base * (0.7 + rnd() * spread)); }

  // Campaigns follow the naming convention the sidebar teaches:
  // Year_Brand_Product_Platform_Placement_Objective_Audience_Goal_KPI_Strategy
  var CAMPS = {
    google: [
      '2026_DemoBrand_App_Google_UAC_Install_AllUsers_Install_CPI_Prospecting',
      '2026_DemoBrand_Shop_Google_Search_Purchase_Brand_Purchase_CPP_Prospecting',
      '2026_DemoBrand_Shop_Google_PMax_Clicks_Generic_Clicks_CPC_Prospecting'
    ],
    meta: [
      '2026_DemoBrand_App_Meta_Feed_Install_Lookalike_Install_CPI_Prospecting',
      '2026_DemoBrand_Brand_Meta_Reels_Reach_Broad_Reach_CPM_Prospecting',
      '2026_DemoBrand_Shop_Meta_Feed_Purchase_Retarget_Purchase_CPP_Retargeting'
    ],
    tiktok: [
      '2026_DemoBrand_App_TikTok_InFeed_Install_Broad_Install_CPI_Prospecting',
      '2026_DemoBrand_Brand_TikTok_TopView_Views_Broad_Views_CPV_Prospecting'
    ]
  };

  function sheet(name, headers) {
    var name2 = DEMO_PREFIX + name;
    var sh = ss.getSheetByName(name2);
    if (sh) sh.clear(); else sh = ss.insertSheet(name2);
    sh.getRange(1, 1, 1, headers.length).setValues([headers]);
    return sh;
  }

  // Google: generic Conversions column, routed by campaign goal.
  var g = sheet('Google', ['Date', 'Campaign name', 'Ad group name', 'Cost', 'Impressions', 'Engagements', 'Clicks', 'Video views', 'Conversions']);
  var rows = [];
  dates.forEach(function(d) {
    CAMPS.google.forEach(function(c, ci) {
      var impr = n(40000 + ci * 15000, 0.8);
      var clicks = Math.round(impr * (0.01 + rnd() * 0.03));
      rows.push([iso(d), c, 'AG-' + (ci + 1), n(900000, 0.7), impr, n(impr * 0.02, 0.5), clicks,
                 n(impr * 0.05, 0.6), Math.round(clicks * (0.05 + rnd() * 0.15))]);
    });
  });
  g.getRange(2, 1, rows.length, 9).setValues(rows);

  var m = sheet('Meta', ['Date', 'Campaign name', 'Ad set name', 'Cost', 'Reach', 'Impressions', 'Frequency', 'Post engagements', 'Link clicks', 'ThruPlay actions', 'Mobile app installs', 'Mobile app purchases']);
  rows = [];
  dates.forEach(function(d) {
    CAMPS.meta.forEach(function(c, ci) {
      var impr = n(90000 + ci * 20000, 0.8);
      rows.push([iso(d), c, 'AS-' + (ci + 1), n(1200000, 0.7), Math.round(impr * 0.75), impr,
                 Math.round((1.1 + rnd() * 0.6) * 100) / 100, n(impr * 0.04, 0.5),
                 n(impr * 0.008, 0.6), n(impr * 0.06, 0.5), n(120, 0.9), n(40, 1.2)]);
    });
  });
  m.getRange(2, 1, rows.length, 12).setValues(rows);

  var t = sheet('TikTok', ['Date', 'Campaign name', 'Ad group name', 'Cost', 'Reach', 'Impressions', 'Frequency', 'Clicks', '15-second video views (focused view)', 'Paid likes', 'App installs', 'Purchase events', 'Engagements']);
  rows = [];
  dates.forEach(function(d) {
    CAMPS.tiktok.forEach(function(c, ci) {
      var impr = n(60000 + ci * 30000, 0.9);
      rows.push([iso(d), c, 'AG-TT-' + (ci + 1), n(800000, 0.8), Math.round(impr * 0.7), impr,
                 Math.round((1.2 + rnd() * 0.5) * 100) / 100, n(impr * 0.015, 0.6),
                 n(impr * 0.08, 0.5), n(impr * 0.005, 0.8), n(180, 0.9), n(25, 1.4), n(impr * 0.09, 0.5)]);
    });
  });
  t.getRange(2, 1, rows.length, 13).setValues(rows);

  var allCamps = CAMPS.google.concat(CAMPS.meta, CAMPS.tiktok);
  var ga = sheet('GA4', ['Date', 'Session campaign name', 'Event name', 'Sessions', 'New users', 'Purchases']);
  rows = [];
  dates.forEach(function(d) {
    allCamps.forEach(function(c) {
      if (rnd() < 0.3) return;
      rows.push([iso(d), c, 'session_start', n(600, 0.9), n(350, 0.9), n(8, 1.5)]);
    });
  });
  ga.getRange(2, 1, rows.length, 6).setValues(rows);

  // Appsflyer: DD/MM/YYYY on purpose, to demo the date-format handling.
  var af = sheet('Appsflyer', ['Date', 'Campaign', 'Sessions ltv days cumulative appsflyer', 'Installs appsflyer', 'Revenue ltv days cumulative appsflyer', 'Count ltv days cumulative appsflyer purchase', 'DAU/MAU activity days appsflyer', 'Unique users 0 days on-period appsflyer', 'Unique users 7 days on-period appsflyer', 'Unique users 28 days on-period appsflyer', 'Total attributions appsflyer', 'Uninstalls ltv days cumulative appsflyer']);
  rows = [];
  var appCamps = allCamps.filter(function(c) { return /_App_/.test(c); });
  dates.forEach(function(d) {
    appCamps.forEach(function(c) {
      var installs = n(150, 0.9);
      rows.push([dmy(d), c, n(installs * 12, 0.6), installs, n(installs * 22000, 0.8),
                 n(installs * 0.4, 1.0), Math.round((10 + rnd() * 12) * 100) / 100,
                 installs, Math.round(installs * (0.12 + rnd() * 0.06)),
                 Math.round(installs * (0.05 + rnd() * 0.03)), installs, Math.round(installs * (0.1 + rnd() * 0.15))]);
    });
  });
  af.getRange(2, 1, rows.length, 12).setValues(rows);

  // Store (commerce) tab: UTM campaign joins back to the ads campaigns for
  // most rows; a share of orders stays unattributed, as in real store exports.
  var PRODUCTS = [
    ['Starter Pack 10GB', 'Data Plans'], ['Unlimited Monthly', 'Data Plans'],
    ['Prepaid SIM Bundle', 'Hardware'], ['Router 5G Home', 'Hardware'],
    ['Top-up Voucher 50K', 'Vouchers']
  ];
  var st = sheet('Store', ['Date', 'UTM Campaign', 'Product', 'Category', 'Orders', 'Units', 'Total Sales']);
  rows = [];
  var shopCamps = allCamps.filter(function(c) { return /_Shop_|_App_/.test(c); });
  dates.forEach(function(d) {
    PRODUCTS.forEach(function(p) {
      var camp = rnd() < 0.7 ? shopCamps[Math.floor(rnd() * shopCamps.length)] : '';
      var orders = n(25, 1.2);
      rows.push([iso(d), camp, p[0], p[1], orders, Math.round(orders * (1 + rnd())), n(orders * 95000, 0.6)]);
    });
  });
  st.getRange(2, 1, rows.length, 7).setValues(rows);

  // Report-style breakdown tabs. Without these, "Insert demo data" left every
  // audience section hidden, because each one gates on having rows of its kind.
  // Two of the tabs carry two dimensions each, which is the shape ad platforms
  // actually export: Meta ships age with gender, and platform with placement.
  function breakdownSheet(name, dimHeaders, values) {
    var headers = ['Date', 'Campaign name'].concat(dimHeaders)
      .concat(['Cost', 'Impressions', 'Reach', 'Clicks', 'Post engagements', 'Conversions', 'Revenue']);
    var sh = sheet(name, headers);
    var out = [];
    dates.forEach(function(d) {
      values.forEach(function(v, vi) {
        var impr = n(9000 - vi * 500, 0.9);
        var clicks = Math.round(impr * (0.01 + rnd() * 0.03));
        var conv = Math.round(clicks * (0.03 + rnd() * 0.08));
        var row = [iso(d), allCamps[vi % allCamps.length]];
        for (var k = 0; k < dimHeaders.length; k++) row.push(v[k]);
        row.push(n(120000 - vi * 6000, 0.7), impr, Math.round(impr / (1.05 + rnd() * 0.3)),
                 clicks, Math.round(clicks * (1.5 + rnd() * 3)), conv, n(conv * 90000, 0.6));
        out.push(row);
      });
    });
    sh.getRange(2, 1, out.length, headers.length).setValues(out);
    return name;
  }
  var AGE_GENDER = [];
  ['18-24', '25-34', '35-44', '45-54', '55-64', '65+'].forEach(function(a) {
    ['female', 'male'].forEach(function(gg) { AGE_GENDER.push([a, gg]); });
  });
  AGE_GENDER.push(['25-34', 'unknown']);
  breakdownSheet('Demographics', ['Age', 'Gender'], AGE_GENDER);
  breakdownSheet('Platform Placement', ['Platform', 'Placement'], [
    ['instagram', 'Feed'], ['instagram', 'Instagram Stories'], ['instagram', 'Instagram Reels'],
    ['instagram', 'Explore home'], ['facebook', 'Feed'], ['facebook', 'Facebook Reels'],
    ['facebook', 'Facebook Stories']
  ]);
  breakdownSheet('Device', ['Device'], [['Android'], ['iOS'], ['Desktop'], ['Mobile Web']]);
  // Indonesian province names plus one country, so the "N of M regions shown on
  // map" note is visible and the table-only fallback is demonstrated.
  breakdownSheet('Region', ['Region'], [
    ['DKI Jakarta'], ['Jawa Barat'], ['Jawa Timur'], ['Jawa Tengah'], ['Banten'],
    ['Bali'], ['Sumatera Utara'], ['Sulawesi Selatan'], ['Singapore']
  ]);

  var gr = sheet('Grouping', ['Campaign', 'Campaign Name']);
  rows = [];
  allCamps.forEach(function(c) {
    rows.push([/_App_/.test(c) ? 'App growth' : /_Shop_/.test(c) ? 'Shop sales' : 'Brand awareness', c]);
  });
  gr.getRange(2, 1, rows.length, 2).setValues(rows);

  // Point the dashboard at the demo tabs.
  var sources = [];
  var grouping = null;
  ['Google', 'Meta', 'TikTok', 'GA4', 'Appsflyer', 'Store',
   'Demographics', 'Platform Placement', 'Device', 'Region', 'Grouping'].forEach(function(name) {
    var det = autoDetectSource(DEMO_PREFIX + name);
    if (!det) return;
    if (det.isGrouping) { grouping = det.grouping; return; }
    sources.push({name: DEMO_PREFIX + name, sourceType: det.sourceType, platform: det.platform,
                  dateFormat: 'auto', columnMap: det.columnMap, extraMetrics: [], eventFilter: null,
                  conversionRouting: true, breakdownKind: det.breakdownKind || null,
                  headers: det.headers || []});
  });
  // Same rewrite the zero-config path uses, so a tab holding two dimensions
  // becomes one source per dimension here too.
  sources = splitMultiDimSources_(sources);
  sources.forEach(function(src) { delete src.headers; });
  saveConfig({
    sources: sources,
    groupingSheet: grouping,
    naming: defaultNaming(),
    customMetrics: [],
    display: {brandName: 'Demo Brand', accentColor: '#00D9A3', currency: 'Rp', locale: 'id-ID',
              darkDefault: true, visibleKpis: {}, appFunnel: [], webFunnel: [],
              defaultDatePreset: 'last30', vertical: 'app', labels: {}},
    savedAt: new Date().toISOString()
  });
}
