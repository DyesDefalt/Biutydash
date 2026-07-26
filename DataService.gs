// Databridge Dash - Data reading, normalization, auto-detection.
// Reads configured sheet tabs, maps columns to canonical roles per source type,
// normalizes dates to yyyy-MM-dd and numbers to floats, and returns a compact
// array payload the dashboard consumes client-side.

var MAX_ROWS_PER_SHEET = 50000;

// Canonical roles per source type. Order defines payload column order.
var SOURCE_ROLES = {
  ads: ['date', 'campaign', 'adset', 'cost', 'impressions', 'clicks', 'views',
        'engagements', 'installs', 'purchases', 'webPurchases', 'conversions', 'revenue'],
  mmp: ['date', 'campaign', 'sessions', 'installs', 'purchases', 'purchases2',
        'revenue', 'arpu', 'dauMau', 'unique0', 'unique7', 'unique14', 'unique21',
        'unique28', 'totalAttr', 'uninstalls'],
  web: ['date', 'campaign', 'event', 'sessions', 'newUsers', 'purchases'],
  // Commerce platforms (Shopify, WooCommerce, TikTok Shop, Shopee, ...).
  // campaign (UTM) is optional: rows without one stay in store totals as
  // unattributed and simply do not join to ads.
  store: ['date', 'campaign', 'product', 'category', 'orders', 'units', 'revenue'],
  // Report-style breakdowns (age, gender, geo, device, placement, creative):
  // one dimension column + metrics. One tab = one dimension; the dashboard
  // renders a section per breakdown kind. kind + platform are added at emit time.
  breakdown: ['date', 'campaign', 'dimension', 'cost', 'impressions', 'clicks', 'conversions', 'revenue']
};

var STRING_ROLES = {date: 1, campaign: 1, adset: 1, event: 1, product: 1, category: 1, dimension: 1};

// --- Sheet reading ---

function getSheetNames() {
  return SpreadsheetApp.getActiveSpreadsheet().getSheets().map(function(s) {
    return s.getName();
  });
}

function getSheetHeaders(sheetName) {
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(sheetName);
  if (!sheet) return [];
  var lastCol = sheet.getLastColumn();
  if (lastCol === 0) return [];
  return sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(String);
}

function getSheetData_(sheetName) {
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(sheetName);
  if (!sheet) return {headers: [], rows: []};
  var lastCol = sheet.getLastColumn();
  var lastRow = sheet.getLastRow();
  if (lastCol === 0 || lastRow === 0) return {headers: [], rows: []};
  var headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(String);
  var dataRows = Math.min(lastRow - 1, MAX_ROWS_PER_SHEET);
  var rows = dataRows > 0 ? sheet.getRange(2, 1, dataRows, lastCol).getValues() : [];
  return {headers: headers, rows: rows};
}

// --- Normalization helpers ---

function parseNum_(v) {
  if (typeof v === 'number') return isNaN(v) ? 0 : v;
  if (v === null || v === undefined || v === '') return 0;
  var s = String(v).replace(/,/g, '').replace(/%/g, '').replace(/Rp/gi, '').trim();
  if (s === '-' || s === '') return 0;
  var n = Number(s);
  return isNaN(n) ? 0 : n;
}

// Decide day-first vs month-first for slash/dot/dash dates by sampling values:
// any first segment > 12 proves dmy; any second segment > 12 proves mdy.
function detectDayFirst_(samples) {
  for (var i = 0; i < samples.length; i++) {
    var m = String(samples[i]).match(/^(\d{1,2})[\/\.\-](\d{1,2})[\/\.\-](\d{2,4})$/);
    if (!m) continue;
    if (parseInt(m[1], 10) > 12) return true;
    if (parseInt(m[2], 10) > 12) return false;
  }
  return true; // default day-first (id-ID and most non-US exports)
}

function normalizeDate_(v, tz, dayFirst) {
  if (v === null || v === undefined || v === '') return '';
  if (Object.prototype.toString.call(v) === '[object Date]') {
    if (isNaN(v.getTime())) return '';
    return Utilities.formatDate(v, tz, 'yyyy-MM-dd');
  }
  var s = String(v).trim();
  var iso = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (iso) return iso[1] + '-' + pad2_(iso[2]) + '-' + pad2_(iso[3]);
  var m = s.match(/^(\d{1,2})[\/\.\-](\d{1,2})[\/\.\-](\d{2,4})$/);
  if (m) {
    var d = dayFirst ? m[1] : m[2];
    var mo = dayFirst ? m[2] : m[1];
    var y = m[3].length === 2 ? '20' + m[3] : m[3];
    return y + '-' + pad2_(mo) + '-' + pad2_(d);
  }
  return '';
}

function pad2_(n) {
  n = String(parseInt(n, 10));
  return n.length === 1 ? '0' + n : n;
}

// --- Main payload ---

function getDashboardData() {
  var config = getConfig();
  // Zero-config first run: scan all tabs and auto-configure detectable sources.
  if (!config || !config.sources || config.sources.length === 0) {
    config = autoConfigureFromTabs_();
    if (config) {
      try { saveConfig(config); } catch (e) { /* still serve data; sidebar can save later */ }
    }
  }
  var tz = SpreadsheetApp.getActiveSpreadsheet().getSpreadsheetTimeZone() || 'Etc/GMT';
  var out = {
    ads: {cols: [], rows: [], fixed: SOURCE_ROLES.ads.length + 1},
    mmp: {cols: [], rows: [], fixed: SOURCE_ROLES.mmp.length},
    web: {cols: [], rows: [], fixed: SOURCE_ROLES.web.length},
    store: {cols: [], rows: [], fixed: SOURCE_ROLES.store.length},
    breakdown: {cols: [], rows: [], fixed: SOURCE_ROLES.breakdown.length + 2},
    groupings: [],
    config: config,
    meta: {adRows: 0, mmpRows: 0, webRows: 0, storeRows: 0, breakdownRows: 0, groupCount: 0, sheetsUsed: 0,
           errors: [], generatedAt: new Date().toISOString()}
  };
  if (!config || !config.sources || config.sources.length === 0) return out;

  // Column layout per source type: fixed roles + union of extra metric keys.
  var extrasByType = {ads: [], mmp: [], web: [], store: [], breakdown: []};
  config.sources.forEach(function(src) {
    var type = src.sourceType || 'ads';
    (src.extraMetrics || []).forEach(function(em) {
      if (em.key && extrasByType[type] && extrasByType[type].indexOf(em.key) === -1) {
        extrasByType[type].push(em.key);
      }
    });
  });
  ['ads', 'mmp', 'web', 'store', 'breakdown'].forEach(function(type) {
    var cols = SOURCE_ROLES[type].concat(extrasByType[type]);
    if (type === 'ads') cols = ['platform'].concat(cols);
    // Breakdown rows lead with kind + platform so multiple kinds/platforms coexist.
    if (type === 'breakdown') cols = ['kind', 'platform'].concat(cols);
    out[type].cols = cols;
    // Count of leading fixed columns (prefixes + canonical roles). The client
    // slices extra metrics at this offset instead of hardcoding role counts.
    out[type].fixed = cols.length - extrasByType[type].length;
  });

  config.sources.forEach(function(src) {
    var type = src.sourceType || 'ads';
    if (!SOURCE_ROLES[type]) return;
    var data = getSheetData_(src.name);
    if (data.headers.length === 0) {
      out.meta.errors.push('Sheet "' + src.name + '" not found or empty');
      return;
    }
    out.meta.sheetsUsed++;

    var colMap = src.columnMap || {};
    var roleIdx = {};
    SOURCE_ROLES[type].forEach(function(role) {
      if (colMap[role]) {
        var idx = data.headers.indexOf(colMap[role]);
        if (idx !== -1) roleIdx[role] = idx;
      }
    });
    var extraIdx = {};
    (src.extraMetrics || []).forEach(function(em) {
      if (!em.key || !em.header) return;
      var idx = data.headers.indexOf(em.header);
      if (idx !== -1) extraIdx[em.key] = idx;
    });

    // Date format: explicit or auto-detected from string date samples.
    var dayFirst = true;
    if (src.dateFormat === 'mdy') dayFirst = false;
    else if (src.dateFormat === 'dmy') dayFirst = true;
    else if (roleIdx.date !== undefined) {
      var samples = [];
      for (var i = 0; i < data.rows.length && samples.length < 50; i++) {
        var dv = data.rows[i][roleIdx.date];
        if (typeof dv === 'string' && dv) samples.push(dv);
      }
      dayFirst = detectDayFirst_(samples);
    }

    // Optional event filter for long-format web (GA4) sheets.
    var eventFilter = null;
    if (type === 'web' && src.eventFilter && src.eventFilter.values &&
        src.eventFilter.values.length && roleIdx.event !== undefined) {
      eventFilter = {};
      src.eventFilter.values.forEach(function(v) { eventFilter[String(v).toLowerCase()] = 1; });
    }

    // Breakdown kind: explicit config, else inferred from the dimension header.
    var bkind = type === 'breakdown'
      ? (src.breakdownKind || detectBreakdownKind_(colMap.dimension || '') || 'other')
      : '';

    data.rows.forEach(function(row) {
      var date = roleIdx.date !== undefined ? normalizeDate_(row[roleIdx.date], tz, dayFirst) : '';
      var campaign = roleIdx.campaign !== undefined ? String(row[roleIdx.campaign]).trim() : '';
      if (type === 'breakdown') {
        var dimVal = roleIdx.dimension !== undefined ? String(row[roleIdx.dimension]).trim() : '';
        if (!dimVal) return; // a breakdown row is only useful with a dimension value
      } else if (!date && !campaign) {
        return;
      }
      if (eventFilter) {
        var ev = String(row[roleIdx.event]).trim().toLowerCase();
        if (!eventFilter[ev]) return;
      }

      var rec = [];
      if (type === 'ads') rec.push(src.platform || 'Custom');
      else if (type === 'breakdown') { rec.push(bkind); rec.push(src.platform || 'Custom'); }
      SOURCE_ROLES[type].forEach(function(role) {
        if (role === 'date') { rec.push(date); return; }
        if (role === 'campaign') { rec.push(campaign); return; }
        var idx = roleIdx[role];
        if (STRING_ROLES[role]) {
          rec.push(idx !== undefined ? String(row[idx]).trim() : '');
        } else {
          rec.push(idx !== undefined ? parseNum_(row[idx]) : 0);
        }
      });
      extrasByType[type].forEach(function(key) {
        rec.push(extraIdx[key] !== undefined ? parseNum_(row[extraIdx[key]]) : 0);
      });
      out[type].rows.push(rec);
    });
  });

  // Grouping sheet: [group label, campaign name]
  if (config.groupingSheet && config.groupingSheet.name) {
    var g = getSheetData_(config.groupingSheet.name);
    var gi = g.headers.indexOf(config.groupingSheet.groupCol);
    var ci = g.headers.indexOf(config.groupingSheet.campaignCol);
    if (gi !== -1 && ci !== -1) {
      var seen = {};
      g.rows.forEach(function(row) {
        var grp = String(row[gi]).trim();
        var camp = String(row[ci]).trim();
        if (grp && camp) {
          out.groupings.push([grp, camp]);
          seen[grp] = 1;
        }
      });
      out.meta.groupCount = Object.keys(seen).length;
    } else {
      out.meta.errors.push('Grouping sheet columns not found');
    }
  }

  out.meta.adRows = out.ads.rows.length;
  out.meta.mmpRows = out.mmp.rows.length;
  out.meta.webRows = out.web.rows.length;
  out.meta.storeRows = out.store.rows.length;
  out.meta.breakdownRows = out.breakdown.rows.length;
  return out;
}

// Infer a breakdown kind from the dimension column header.
function detectBreakdownKind_(header) {
  var h = String(header || '').toLowerCase();
  if (/gender|sex/.test(h)) return 'gender';
  if (/\bage\b|age ?group|age ?range/.test(h)) return 'age';
  if (/device|^os$|operating system|platform \(device\)/.test(h)) return 'device';
  if (/placement|position|network|publisher platform/.test(h)) return 'placement';
  if (/ad name|creative|asset/.test(h)) return 'creative';
  if (/country|region|province|state|city|geo|location|dma|metro/.test(h)) return 'geo';
  return 'other';
}

// Unique campaign names from configured ads sources (sidebar previews:
// naming convention builder, goal rule matching, AI classification).
function getCampaignSamples(limit) {
  limit = limit || 2000;
  var config = getConfig();
  if (!config || !config.sources) return [];
  var seen = {};
  var names = [];
  // Scan the campaign column of EVERY source that maps one (ads, mmp, web, store,
  // breakdown), so naming-convention and goal rules cover all datasets, not just
  // the ad platforms.
  config.sources.forEach(function(src) {
    if (names.length >= limit) return;
    var col = (src.columnMap || {}).campaign;
    if (!col) return;
    var data = getSheetData_(src.name);
    var idx = data.headers.indexOf(col);
    if (idx === -1) return;
    for (var i = 0; i < data.rows.length && names.length < limit; i++) {
      var c = String(data.rows[i][idx]).trim();
      if (c && !seen[c]) { seen[c] = 1; names.push(c); }
    }
  });
  return names;
}

// Build a full config by scanning every tab: data sources need at least a date,
// a campaign and a value column; the first grouping-shaped tab becomes the
// grouping sheet. Returns null when nothing usable is found.
function autoConfigureFromTabs_() {
  var names = getSheetNames();
  var sources = [];
  var grouping = null;
  names.forEach(function(name) {
    var det = autoDetectSource(name);
    if (!det) return;
    if (det.isGrouping) {
      if (!grouping) grouping = det.grouping;
      return;
    }
    var cm = det.columnMap || {};
    if (!cm.date) return;
    // Organic sources (YouTube Analytics, UGC trackers) have no cost column;
    // any volume metric qualifies. Stores may lack a campaign column entirely.
    if (det.sourceType === 'ads' && (!cm.campaign || (!cm.cost && !cm.impressions && !cm.views && !cm.clicks))) return;
    if (det.sourceType === 'mmp' && (!cm.campaign || (!cm.sessions && !cm.installs))) return;
    if (det.sourceType === 'web' && (!cm.campaign || !cm.sessions)) return;
    if (det.sourceType === 'store' && !cm.revenue && !cm.orders) return;
    if (det.sourceType === 'breakdown' && (!cm.dimension || (!cm.cost && !cm.impressions && !cm.clicks))) return;
    sources.push({
      name: name, sourceType: det.sourceType, platform: det.platform,
      dateFormat: 'auto', columnMap: cm, extraMetrics: [], eventFilter: null,
      conversionRouting: true, breakdownKind: det.breakdownKind || null
    });
  });
  if (!sources.length) return null;
  return {
    sources: sources,
    groupingSheet: grouping,
    naming: defaultNaming(), // ConfigService.gs
    customMetrics: [],
    display: {
      brandName: 'Ad Performance', accentColor: '#2563eb', currency: 'Rp',
      locale: 'id-ID', darkDefault: true, visibleKpis: {}, labels: {},
      vertical: 'custom', appFunnel: [], webFunnel: [], defaultDatePreset: 'all'
    },
    autoConfigured: true,
    savedAt: new Date().toISOString()
  };
}

// --- Auto-detection ---

var PLATFORM_PRESETS = ['Google', 'Meta', 'TikTok', 'LinkedIn', 'X', 'Microsoft Ads', 'Apple Search Ads',
  'Line Ads', 'Yahoo', 'DV360', 'YouTube Organic', 'UGC', 'GA4', 'Appsflyer',
  'Shopify', 'WooCommerce', 'TikTok Shop', 'Shopee', 'Custom'];

// Ordered header regex candidates per source type & role; first match wins.
var DETECT_PATTERNS = {
  ads: {
    date:        [/^date$/i, /^day$/i],
    campaign:    [/^campaign name$/i, /^campaign$/i, /campaign.*name/i],
    adset:       [/^ad ?set name$/i, /^ad ?group name$/i, /ad ?set|ad ?group|insertion order|line item/i],
    cost:        [/^cost$/i, /^spend$/i, /^total spent$/i, /amount spent|revenue \(adv currency\)|media cost/i],
    impressions: [/^impressions?$/i],
    clicks:      [/^link clicks$/i, /^clicks$/i, /^taps$/i],
    views:       [/^thruplay actions?$/i, /15.second video views/i, /^video views$/i, /video views/i, /^views$/i],
    engagements: [/^post engagements$/i, /^engagements$/i, /tweet engagements/i],
    installs:    [/^mobile app installs$/i, /^app installs$/i, /app.*install/i],
    purchases:   [/^mobile app purchases$/i, /^purchase events$/i, /^purchases$/i],
    conversions: [/^conversions$/i, /^total conversions$/i],
    revenue:     [/^revenue$/i, /conversion value/i]
  },
  mmp: {
    date:      [/^date$/i],
    campaign:  [/^campaign$/i, /^campaign name$/i],
    sessions:  [/^sessions/i],
    installs:  [/^installs/i],
    purchases: [/count ltv.*(paymentoutcome|purchase)/i, /purchase/i],
    purchases2:[/count ltv.*(fulfillment|sts_)/i],
    revenue:   [/^revenue/i],
    arpu:      [/^arpu ltv/i, /^arpu/i],
    dauMau:    [/dau.?mau/i],
    unique0:   [/unique users 0 /i],
    unique7:   [/unique users 7 /i],
    unique14:  [/unique users 14 /i],
    unique21:  [/unique users 21 /i],
    unique28:  [/unique users 28 /i],
    totalAttr: [/total attributions/i],
    uninstalls:[/^uninstalls/i]
  },
  web: {
    date:      [/^date$/i],
    campaign:  [/^session campaign name$/i, /campaign/i],
    event:     [/^event name$/i],
    sessions:  [/^sessions$/i],
    newUsers:  [/^new users$/i],
    purchases: [/^total purchases$/i, /^purchases$/i]
  },
  store: {
    date:     [/^date$/i, /^day$/i, /order.*date|created at/i],
    campaign: [/utm.*campaign/i, /^campaign( name)?$/i],
    product:  [/^product( title| name)?$/i, /item name|lineitem name|^sku name$/i],
    category: [/^(product )?category$/i, /^product type$/i, /collection/i],
    orders:   [/^(total )?orders?$/i, /^transactions$/i, /jumlah pesanan/i],
    units:    [/^(net )?(items|units)( sold)?$/i, /^quantity$/i, /^qty$/i],
    revenue:  [/^(total |gross |net )?(sales|revenue)$/i, /^gmv$/i, /total penjualan/i]
  },
  breakdown: {
    date:        [/^date$/i, /^day$/i],
    campaign:    [/^campaign name$/i, /^campaign$/i],
    // The single dimension column: geo, age, gender, device, placement or creative.
    dimension:   [/^age$|age ?group|age ?range/i, /gender|^sex$/i,
                  /^device$|device type|^os$|operating system/i,
                  /placement|^position$|publisher platform|network/i,
                  /^ad name$|^creative( name)?$|asset name/i,
                  /country|region|province|state|^city$|geo|location|dma|metro/i],
    cost:        [/^cost$/i, /^spend$/i, /^amount spent$/i, /^total spent$/i, /media cost/i],
    impressions: [/^impressions?$/i],
    clicks:      [/^link clicks$/i, /^clicks$/i, /^taps$/i],
    conversions: [/^conversions$/i, /^results$/i, /^purchases$/i, /^leads$/i],
    revenue:     [/^revenue$/i, /conversion value|purchase value/i]
  }
};

// Detect platform + sourceType from headers. Returns {platform, sourceType}.
function detectPlatform_(headers) {
  function has(re) {
    for (var i = 0; i < headers.length; i++) if (re.test(headers[i])) return true;
    return false;
  }
  // Analytics and attribution first: their headers are the most distinctive.
  if (has(/session campaign name/i)) return {platform: 'GA4', sourceType: 'web'};
  if (has(/appsflyer/i)) return {platform: 'Appsflyer', sourceType: 'mmp'};

  // Commerce exports: a product column next to orders/sales means a store.
  var looksStore = (has(/^product( title| name)?$/i) || has(/lineitem name|item name/i)) &&
                   (has(/orders?|transactions|quantity|qty|units/i) || has(/sales|revenue|gmv/i));
  if (looksStore) {
    if (has(/lineitem|shopify/i)) return {platform: 'Shopify', sourceType: 'store'};
    if (has(/woocommerce|coupon/i)) return {platform: 'WooCommerce', sourceType: 'store'};
    if (has(/tiktok/i)) return {platform: 'TikTok Shop', sourceType: 'store'};
    if (has(/shopee|jumlah pesanan/i)) return {platform: 'Shopee', sourceType: 'store'};
    return {platform: 'Custom', sourceType: 'store'};
  }

  // Report-style breakdowns: a distinctive dimension column (age/gender/device/
  // placement/creative/geo) alongside metrics, but not a store/analytics tab.
  var hasBreakdownMetric = has(/^cost$|^spend$|^amount spent$|^total spent$|^impressions?$|^clicks$|^link clicks$/i);
  function firstDimHeader() {
    for (var i = 0; i < headers.length; i++) {
      var k = detectBreakdownKind_(headers[i]);
      if (k !== 'other') return {header: headers[i], kind: k};
    }
    return null;
  }
  var dim = hasBreakdownMetric ? firstDimHeader() : null;
  if (dim) {
    var bp = has(/thruplay|reach/i) ? 'Meta' : has(/tiktok|15.second/i) ? 'TikTok' :
             has(/^ad group name$|^network$/i) ? 'Google' : 'Custom';
    return {platform: bp, sourceType: 'breakdown', breakdownKind: dim.kind};
  }

  // Ad platforms by their signature columns.
  if (has(/thruplay|^ad set name$/i)) return {platform: 'Meta', sourceType: 'ads'};
  if (has(/15.second video views|paid likes|purchase events/i)) return {platform: 'TikTok', sourceType: 'ads'};
  if (has(/^taps$/i)) return {platform: 'Apple Search Ads', sourceType: 'ads'};
  if (has(/^total spent$|sponsored/i)) return {platform: 'LinkedIn', sourceType: 'ads'};
  if (has(/tweet|promoted/i)) return {platform: 'X', sourceType: 'ads'};
  if (has(/insertion order|line item/i)) return {platform: 'DV360', sourceType: 'ads'};
  if (has(/watch time|average view duration|subscribers/i)) return {platform: 'YouTube Organic', sourceType: 'ads'};
  if (has(/^ad group name$/i) || (has(/^campaign name$/i) && has(/^conversions$/i))) {
    // Google and Microsoft Ads share this shape; default to Google, editable in the sidebar.
    return {platform: 'Google', sourceType: 'ads'};
  }
  return {platform: 'Custom', sourceType: 'ads'};
}

function detectColumnMap_(headers, sourceType) {
  var patterns = DETECT_PATTERNS[sourceType] || DETECT_PATTERNS.ads;
  var result = {};
  var used = {};
  Object.keys(patterns).forEach(function(role) {
    result[role] = null;
    var cands = patterns[role];
    for (var p = 0; p < cands.length && !result[role]; p++) {
      for (var h = 0; h < headers.length; h++) {
        if (!used[h] && cands[p].test(headers[h])) {
          result[role] = headers[h];
          used[h] = 1;
          break;
        }
      }
    }
  });
  return result;
}

// One-shot detection for the sidebar: type, platform, column map, grouping hint.
function autoDetectSource(sheetName) {
  var headers = getSheetHeaders(sheetName);
  if (!headers.length) return null;

  // Grouping sheet heuristic: two text columns named like Campaign/Group.
  var lower = headers.map(function(h) { return h.toLowerCase().trim(); });
  if (headers.length <= 3 && lower.indexOf('campaign name') !== -1 &&
      (lower.indexOf('campaign') !== -1 || lower.indexOf('group') !== -1 || lower.indexOf('grouping') !== -1)) {
    var groupCol = headers[lower.indexOf('campaign') !== -1 ? lower.indexOf('campaign') :
                   (lower.indexOf('group') !== -1 ? lower.indexOf('group') : lower.indexOf('grouping'))];
    return {
      isGrouping: true,
      headers: headers,
      grouping: {name: sheetName, groupCol: groupCol, campaignCol: headers[lower.indexOf('campaign name')]}
    };
  }

  var det = detectPlatform_(headers);
  return {
    isGrouping: false,
    headers: headers,
    platform: det.platform,
    sourceType: det.sourceType,
    breakdownKind: det.breakdownKind || null,
    columnMap: detectColumnMap_(headers, det.sourceType),
    dateFormat: 'auto'
  };
}

// --- Manual data entry (Data Entry view) ---

// Allowlist: a row may only be written to a tab that is configured as an ads
// source, so the dialog can never write into arbitrary tabs.
function manualEntrySource_(sheetName) {
  var config = getConfig();
  if (!config || !config.sources) return null;
  for (var i = 0; i < config.sources.length; i++) {
    var src = config.sources[i];
    if (src.name === sheetName && (src.sourceType || 'ads') === 'ads') return src;
  }
  return null;
}

// entry = {sheetName, date:'yyyy-mm-dd', campaign, impressions, clicks, cost,
// conversions, revenue}. Metric keys match ads roles; unmapped roles are
// skipped. Builds a full-width row from the live header row so column drift
// can never shift values into the wrong column.
function appendManualRow(entry) {
  try {
    if (!entry || typeof entry !== 'object' || !entry.sheetName) {
      return {ok: false, error: 'Missing entry data.'};
    }
    var src = manualEntrySource_(String(entry.sheetName));
    if (!src) return {ok: false, error: 'Sheet "' + entry.sheetName + '" is not a configured ads source.'};
    var colMap = src.columnMap || {};
    if (!colMap.date || !colMap.campaign) {
      return {ok: false, error: 'Map the date and campaign columns for this source in the sidebar first.'};
    }
    var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(src.name);
    if (!sheet) return {ok: false, error: 'Sheet "' + src.name + '" not found.'};
    var lastCol = sheet.getLastColumn();
    if (!lastCol) return {ok: false, error: 'Sheet "' + src.name + '" has no header row.'};
    var headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(String);
    var dIdx = headers.indexOf(colMap.date);
    var cIdx = headers.indexOf(colMap.campaign);
    if (dIdx === -1 || cIdx === -1) {
      return {ok: false, error: 'The mapped date or campaign column no longer exists in the sheet.'};
    }

    var campaign = String(entry.campaign || '').trim();
    if (!campaign) return {ok: false, error: 'Campaign name is required.'};
    // A leading = or + would be stored as a live formula; force literal text.
    if (/^[=+]/.test(campaign)) campaign = "'" + campaign;
    var dateStr = String(entry.date || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return {ok: false, error: 'Date must be yyyy-mm-dd.'};
    // Parse in the spreadsheet's timezone: Sheets renders instants in the
    // spreadsheet tz, while new Date() would use the script tz and shift the
    // day for buyers west of it.
    var tz = SpreadsheetApp.getActiveSpreadsheet().getSpreadsheetTimeZone() || 'Etc/GMT';
    var dateVal;
    try {
      dateVal = Utilities.parseDate(dateStr, tz, 'yyyy-MM-dd');
    } catch (pe) {
      dateVal = new Date(dateStr + 'T00:00:00');
    }
    if (!dateVal || isNaN(dateVal.getTime())) return {ok: false, error: 'Date is not valid.'};

    var row = headers.map(function() { return ''; });
    var placed = 0;
    ['impressions', 'clicks', 'cost', 'conversions', 'revenue'].forEach(function(field) {
      if (entry[field] === undefined || entry[field] === null || entry[field] === '') return;
      if (!colMap[field]) return;
      var idx = headers.indexOf(colMap[field]);
      if (idx === -1) return;
      var n = parseNum_(entry[field]);
      row[idx] = n < 0 ? 0 : n;
      placed++;
    });
    if (!placed) return {ok: false, error: 'Enter at least one metric value.'};
    row[dIdx] = dateVal;
    row[cIdx] = campaign;
    sheet.appendRow(row);
    return {ok: true, sheet: src.name, rowIndex: sheet.getLastRow()};
  } catch (e) {
    return {ok: false, error: wrapStorageError_(e).message};
  }
}

// Last N data rows of a configured ads source, newest first, dates normalized.
function getRecentRows(sheetName, limit) {
  try {
    var src = manualEntrySource_(String(sheetName || ''));
    if (!src) return {ok: false, error: 'Sheet "' + sheetName + '" is not a configured ads source.'};
    var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(src.name);
    if (!sheet) return {ok: false, error: 'Sheet "' + src.name + '" not found.'};
    var lastCol = sheet.getLastColumn();
    var lastRow = sheet.getLastRow();
    if (!lastCol || lastRow < 1) return {ok: true, headers: [], rows: []};
    var headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(String);
    var n = Math.max(1, Math.min(parseInt(limit, 10) || 10, 50));
    var count = Math.min(lastRow - 1, n);
    if (count <= 0) return {ok: true, headers: headers, rows: []};
    var tz = SpreadsheetApp.getActiveSpreadsheet().getSpreadsheetTimeZone() || 'Etc/GMT';
    var rows = sheet.getRange(lastRow - count + 1, 1, count, lastCol).getValues().map(function(r) {
      return r.map(function(v) {
        if (Object.prototype.toString.call(v) === '[object Date]') {
          return isNaN(v.getTime()) ? '' : Utilities.formatDate(v, tz, 'yyyy-MM-dd');
        }
        return v === null || v === undefined ? '' : v;
      });
    });
    rows.reverse();
    return {ok: true, headers: headers, rows: rows};
  } catch (e) {
    return {ok: false, error: wrapStorageError_(e).message};
  }
}
