// Databridge Dash - Data reading, normalization, auto-detection.
// Reads configured sheet tabs, maps columns to canonical roles per source type,
// normalizes dates to yyyy-MM-dd and numbers to floats, and returns a compact
// array payload the dashboard consumes client-side.

var MAX_ROWS_PER_SHEET = 50000;

// Canonical roles per source type. Order defines payload column order.
var SOURCE_ROLES = {
  // reach, landingViews and conversions2/3 are appended so existing column
  // indices are undisturbed. They exist because a Meta lead-gen export carries
  // none of the roles above for its actual result: the outcome sits in "Website
  // leads", "Website contacts" and "Messaging conversations started", reach and
  // frequency are its headline delivery metrics, and landing page views are the
  // step between a click and a lead. Without them such a workbook reported zero
  // conversions and no cost per result on every card, table and alert.
  ads: ['date', 'campaign', 'adset', 'cost', 'impressions', 'clicks', 'views',
        'engagements', 'installs', 'purchases', 'webPurchases', 'conversions', 'revenue',
        'reach', 'landingViews', 'conversions2', 'conversions3'],
  mmp: ['date', 'campaign', 'sessions', 'installs', 'purchases', 'purchases2',
        'revenue', 'arpu', 'dauMau', 'unique0', 'unique7', 'unique14', 'unique21',
        'unique28', 'totalAttr', 'uninstalls'],
  web: ['date', 'campaign', 'event', 'sessions', 'newUsers', 'purchases'],
  // Commerce platforms (Shopify, WooCommerce, TikTok Shop, Shopee, ...).
  // campaign (UTM) is optional: rows without one stay in store totals as
  // unattributed and simply do not join to ads.
  store: ['date', 'campaign', 'product', 'category', 'orders', 'units', 'revenue'],
  // Report-style breakdowns (age, gender, geo, device, placement, creative):
  // one dimension column + metrics, and the dashboard renders a section per
  // breakdown kind. kind + platform are added at emit time.
  //
  // A tab may carry more than one dimension. Meta ships Age and Gender in one
  // export and Platform and Placement in another, so the tab is read once per
  // dimension (see breakdownDimHeaders_) and subDimension carries the outer
  // level when the pair nests, as Placement does inside Platform.
  //
  // conversions2 and conversions3 exist because lead-gen exports spread results
  // over several columns (Meta: website leads, website contacts, messaging
  // conversations started). All three sum into one conversions figure client
  // side. Frequency is deliberately absent: it is impressions/reach and summing
  // it is wrong, so the client derives it.
  breakdown: ['date', 'campaign', 'dimension', 'cost', 'impressions', 'clicks',
              'conversions', 'revenue', 'subDimension', 'reach', 'engagements',
              'conversions2', 'conversions3']
};

var STRING_ROLES = {date: 1, campaign: 1, adset: 1, event: 1, product: 1, category: 1,
                    dimension: 1, subDimension: 1};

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
  // Trailing blanks are dropped rather than stringified. An exported sheet often
  // reports more columns than it has headers, and String(null) turned each one
  // into the literal text "null": nine of them showed up in every column-mapping
  // dropdown in the sidebar and were offered to the detection patterns.
  var raw = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
  var out = [];
  for (var i = 0; i < raw.length; i++) {
    var h = raw[i] === null || raw[i] === undefined ? '' : String(raw[i]).trim();
    out.push(h);
  }
  while (out.length && out[out.length - 1] === '') out.pop();
  return out;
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

// Currency symbols and ISO codes seen in ad and commerce exports. Stripping
// only "Rp" turned every "$1,200" into a silent zero, which is indistinguishable
// from a real zero and reads as a column of no spend.
var CURRENCY_SYMBOLS_ = /[$€£¥₹₩₫฿₱\u00a0\u202f\u2009]/g;
var CURRENCY_CODES_ = /(^|[\s\d])(rp|idr|usd|sgd|myr|rm|eur|gbp|jpy|aud|nzd|cad|php|thb|vnd|inr|krw|cny|hkd|twd)(?=[\s\d]|$)/gi;

function parseNum_(v) {
  if (typeof v === 'number') return isNaN(v) ? 0 : v;
  if (v === null || v === undefined || v === '') return 0;
  var s = String(v).replace(CURRENCY_SYMBOLS_, ' ').replace(CURRENCY_CODES_, '$1').replace(/%/g, '').trim();
  var neg = false;
  if (s.length > 1 && s.charAt(0) === '(' && s.charAt(s.length - 1) === ')') {
    neg = true;                       // accounting notation: (1,200) is -1200
    s = s.slice(1, -1).trim();
  }
  if (s.charAt(0) === '-') { neg = !neg; s = s.slice(1).trim(); }
  else if (s.charAt(0) === '+') { s = s.slice(1).trim(); }
  s = s.replace(/\s/g, '');
  if (s === '' || s === '-') return 0;
  var n = Number(normalizeSeparators_(s));
  if (isNaN(n)) return 0;
  return neg ? -n : n;
}

// Decide which of "." and "," is the decimal mark. Both present: the rightmost
// wins, so 1.234,56 and 1,234.56 both read as 1234.56. Only one present: it
// groups thousands when it repeats, or when a comma splits exactly three
// trailing digits ("125,000"); otherwise it is a decimal mark ("1,5" is 1.5,
// not 15). A single dot on three digits stays decimal, matching Sheets.
function normalizeSeparators_(s) {
  var lastDot = s.lastIndexOf('.');
  var lastComma = s.lastIndexOf(',');
  if (lastDot < 0 && lastComma < 0) return s;
  var dec;
  if (lastDot >= 0 && lastComma >= 0) {
    dec = lastDot > lastComma ? '.' : ',';
  } else {
    var sep = lastDot >= 0 ? '.' : ',';
    var parts = s.split(sep);
    var tail = parts[parts.length - 1];
    var grouped = parts.length > 2 || (sep === ',' && tail.length === 3 && /^\d+$/.test(tail));
    if (grouped) return s.replace(/[.,]/g, '');
    dec = sep;
  }
  return s.replace(dec === '.' ? /,/g : /\./g, '').split(',').join('.');
}

// Decide day-first vs month-first for slash/dot/dash dates by sampling values:
// any first segment > 12 proves dmy; any second segment > 12 proves mdy.
function detectDayFirst_(samples) {
  for (var i = 0; i < samples.length; i++) {
    var m = String(samples[i]).match(/^(\d{1,2})[\/\.\-](\d{1,2})[\/\.\-](\d{2,4})(?:[\sT].*)?$/);
    if (!m) continue;
    if (parseInt(m[1], 10) > 12) return true;
    if (parseInt(m[2], 10) > 12) return false;
  }
  return true; // default day-first (id-ID and most non-US exports)
}

// Reject impossible calendar dates. Without this "2026-13-45" passed through as
// a literal string and sorted past every real December date.
function validYmd_(y, mo, d) {
  y = parseInt(y, 10); mo = parseInt(mo, 10); d = parseInt(d, 10);
  if (isNaN(y) || isNaN(mo) || isNaN(d)) return false;
  if (y < 1970 || y > 2999 || mo < 1 || mo > 12 || d < 1 || d > 31) return false;
  var lengths = [31, (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0 ? 29 : 28,
                 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return d <= lengths[mo - 1];
}

function normalizeDate_(v, tz, dayFirst) {
  if (v === null || v === undefined || v === '') return '';
  if (Object.prototype.toString.call(v) === '[object Date]') {
    if (isNaN(v.getTime())) return '';
    return Utilities.formatDate(v, tz, 'yyyy-MM-dd');
  }
  var s = String(v).trim();
  var iso = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[\sT].*)?$/);
  if (iso) {
    if (!validYmd_(iso[1], iso[2], iso[3])) return '';
    return iso[1] + '-' + pad2_(iso[2]) + '-' + pad2_(iso[3]);
  }
  // Trailing time is common in Shopify and WooCommerce exports; without it these
  // rows normalized to '' and were dropped from every view without a warning.
  var m = s.match(/^(\d{1,2})[\/\.\-](\d{1,2})[\/\.\-](\d{2,4})(?:[\sT].*)?$/);
  if (m) {
    var d = dayFirst ? m[1] : m[2];
    var mo = dayFirst ? m[2] : m[1];
    var y = expandYear_(m[3]);
    if (!validYmd_(y, mo, d)) return '';
    return y + '-' + pad2_(mo) + '-' + pad2_(d);
  }
  return '';
}

// Two-digit years pivot at 70 rather than assuming 20xx, so "01/02/98" is 1998
// and not 2098.
function expandYear_(y) {
  if (y.length !== 2) return y;
  return (parseInt(y, 10) >= 70 ? '19' : '20') + y;
}

function pad2_(n) {
  n = String(parseInt(n, 10));
  return n.length === 1 ? '0' + n : n;
}

// Whole-cell total markers from ad platform exports. Deliberately anchored so a
// real campaign called "Total Rewards Q3" is not mistaken for a summary row.
// \u2013 and \u2014 are the en/em dashes those exports wrap total rows in; they
// are written as escapes so the prose slop gate does not trip on the source.
var SUMMARY_LABEL_RE = /^[\s\-\u2013\u2014]*(grand\s+total|sub\s?total|totals?|all\s+campaigns?|jumlah(\s+total)?|total\s+keseluruhan)\s*(:.*)?[\s\-\u2013\u2014]*$/i;

function isSummaryLabel_(v) {
  var s = String(v == null ? '' : v).trim();
  return s !== '' && SUMMARY_LABEL_RE.test(s);
}

// Collapse sources that would read the same rows twice. Distinctness is tab +
// source type + event filter, so a GA4 tab mapped once per event set survives.
// Breakdown tabs add their kind and dimension column: one tab carrying both
// Age and Gender is two sources reading the same rows for different
// dimensions, and collapsing those to one silently dropped a whole section.
function dedupeSources_(sources, errors) {
  var seen = {};
  var kept = [];
  sources.forEach(function(src) {
    if (!src || !src.name) return;
    var ev = src.eventFilter && src.eventFilter.values ? src.eventFilter.values.slice().sort().join('|') : '';
    var type = src.sourceType || 'ads';
    var dim = type === 'breakdown'
      ? (src.breakdownKind || '') + ' ' + ((src.columnMap && src.columnMap.dimension) || '')
      : '';
    var sig = src.name + ' ' + type + ' ' + ev + ' ' + dim;
    if (seen[sig]) {
      if (errors) errors.push('Sheet "' + src.name + '" is configured more than once; the duplicate was ignored.');
      return;
    }
    seen[sig] = 1;
    kept.push(src);
  });
  return kept;
}

// --- Main payload ---

function getDashboardData() {
  var config = null;
  var configError = '';
  try {
    config = getConfig();
  } catch (e) {
    // Unreadable settings are not absent settings. Auto-configuring here would
    // overwrite a config that exists, so serve an empty payload and say so.
    if (!isConfigCorrupt_(e)) throw e;
    configError = e.message;
  }
  // Zero-config first run: scan all tabs and auto-configure detectable sources.
  var autoSaveError = '';
  if (!configError && (!config || !config.sources || config.sources.length === 0)) {
    config = autoConfigureFromTabs_();
    if (config) {
      try {
        saveConfig(config);
      } catch (e2) {
        // Still serve data, but say why the scan will run again next time.
        autoSaveError = 'Auto-detected sources could not be saved: ' +
          (e2.message || String(e2)) + ' Open the sidebar and press Save.';
      }
    }
  }
  // A config saved before segmented tabs were understood still registers each
  // breakdown export as its own ads source, which counts the same spend once per
  // tab and leaves every audience section empty. It does not correct itself when
  // the script files are updated, so the same rewrite the zero-config path uses
  // runs over a saved config too. It is conservative in the same way: nothing
  // moves unless a campaign-level tab of the same platform stays behind to carry
  // the KPIs.
  var upgradeNote = '';
  if (config && config.sources && config.sources.length) {
    var before = config.sources.length;
    var withHeaders = config.sources.map(function(src) {
      var copy = {};
      Object.keys(src).forEach(function(k) { copy[k] = src[k]; });
      copy.headers = (src.sourceType || 'ads') === 'mmp' || (src.sourceType || 'ads') === 'web' ||
                     (src.sourceType || 'ads') === 'store' ? [] : getSheetHeaders(src.name);
      return copy;
    });
    var rewritten = splitMultiDimSources_(withHeaders);
    rewritten.forEach(function(src) { delete src.headers; });
    if (rewritten.length !== before) {
      config.sources = rewritten;
      upgradeNote = 'Sheets holding a breakdown (region, age, gender, platform or placement) ' +
        'were reading as campaign-level ad sources, which counted their spend more than once. ' +
        'They now feed the audience sections instead. Open the sidebar and press Save to keep this.';
    }
  }

  var tz = SpreadsheetApp.getActiveSpreadsheet().getSpreadsheetTimeZone() || 'Etc/GMT';
  var out = {
    ads: {cols: [], rows: [], fixed: SOURCE_ROLES.ads.length + 2},
    mmp: {cols: [], rows: [], fixed: SOURCE_ROLES.mmp.length},
    web: {cols: [], rows: [], fixed: SOURCE_ROLES.web.length},
    store: {cols: [], rows: [], fixed: SOURCE_ROLES.store.length},
    breakdown: {cols: [], rows: [], fixed: SOURCE_ROLES.breakdown.length + 2},
    groupings: [],
    config: config,
    meta: {adRows: 0, mmpRows: 0, webRows: 0, storeRows: 0, breakdownRows: 0, groupCount: 0, sheetsUsed: 0,
           errors: [], generatedAt: new Date().toISOString()}
  };
  if (configError) out.meta.errors.push(configError);
  if (autoSaveError) out.meta.errors.push(autoSaveError);
  if (upgradeNote) out.meta.errors.push(upgradeNote);
  if (!config || !config.sources || config.sources.length === 0) return out;

  // A config saved before the separator was detected still carries "_". Only
  // correct it when it is still the untouched default and the names disagree,
  // so a buyer who deliberately chose a separator keeps it.
  if (config.naming && (!config.naming.delimiter || config.naming.delimiter === '_')) {
    var guess = detectDelimiter_(campaignSamplesFrom_(config.sources, 400));
    if (guess !== '_') {
      config.naming.delimiter = guess;
      out.meta.errors.push('Campaign names look separated by "' + guess +
        '", not "_". The naming-convention split now uses it. Set it yourself in the sidebar under Naming.');
    }
  }
  if (config.naming && (!config.naming.goalRules || !config.naming.goalRules.length)) {
    config.naming.goalRules = defaultGoalRules();
  }

  // Reading one tab twice doubles every total it feeds. This happens without
  // anyone noticing: the zero-config scan persists a source, then the buyer adds
  // the same tab by hand in the sidebar. Sources are distinct only if they read
  // a different tab, as a different type, or through a different event filter.
  var sources = dedupeSources_(config.sources, out.meta.errors);

  // Column layout per source type: fixed roles + union of extra metric keys.
  var extrasByType = {ads: [], mmp: [], web: [], store: [], breakdown: []};
  sources.forEach(function(src) {
    var type = src.sourceType || 'ads';
    (src.extraMetrics || []).forEach(function(em) {
      if (em.key && extrasByType[type] && extrasByType[type].indexOf(em.key) === -1) {
        extrasByType[type].push(em.key);
      }
    });
  });
  ['ads', 'mmp', 'web', 'store', 'breakdown'].forEach(function(type) {
    var cols = SOURCE_ROLES[type].concat(extrasByType[type]);
    // Ads rows carry their source tab so per-source settings (conversion
    // routing) resolve to the tab that produced the row, not to the first
    // source that happens to share its platform.
    if (type === 'ads') cols = ['platform', 'sheet'].concat(cols);
    // Breakdown rows lead with kind + platform so multiple kinds/platforms coexist.
    if (type === 'breakdown') cols = ['kind', 'platform'].concat(cols);
    out[type].cols = cols;
    // Count of leading fixed columns (prefixes + canonical roles). The client
    // slices extra metrics at this offset instead of hardcoding role counts.
    out[type].fixed = cols.length - extrasByType[type].length;
  });

  sources.forEach(function(src) {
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
      // Stride the whole tab instead of taking the first 50 rows: a
      // chronologically sorted export whose opening fortnight falls on days
      // 1-12 is ambiguous at the top and conclusive further down.
      var samples = [];
      var stride = Math.max(1, Math.floor(data.rows.length / 200));
      for (var i = 0; i < data.rows.length && samples.length < 200; i += stride) {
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

    var badDates = 0;
    var summaryRows = 0;

    data.rows.forEach(function(row) {
      var rawDate = roleIdx.date !== undefined ? row[roleIdx.date] : '';
      var date = roleIdx.date !== undefined ? normalizeDate_(rawDate, tz, dayFirst) : '';
      // A mapped date column that will not parse used to leave the row in the
      // payload with date '', where the client's range filter dropped it. The
      // row counted toward the status chip and contributed to nothing on screen.
      if (roleIdx.date !== undefined && !date) {
        if (rawDate !== '' && rawDate !== null && rawDate !== undefined) badDates++;
        return;
      }
      var campaign = roleIdx.campaign !== undefined ? String(row[roleIdx.campaign]).trim() : '';
      // Google Ads and Meta CSV exports end with a total row. Summed into the
      // account KPIs it doubles every figure on the page.
      if (isSummaryLabel_(campaign)) { summaryRows++; return; }
      if (type === 'breakdown') {
        var dimVal = roleIdx.dimension !== undefined ? String(row[roleIdx.dimension]).trim() : '';
        if (!dimVal) return; // a breakdown row is only useful with a dimension value
        if (isSummaryLabel_(dimVal)) { summaryRows++; return; }
      } else if (!date && !campaign) {
        return;
      }
      if (eventFilter) {
        var ev = String(row[roleIdx.event]).trim().toLowerCase();
        if (!eventFilter[ev]) return;
      }

      var rec = [];
      if (type === 'ads') { rec.push(src.platform || 'Custom'); rec.push(src.name || ''); }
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

    if (badDates) {
      out.meta.errors.push('Sheet "' + src.name + '": ' + badDates +
        ' row(s) skipped, the date column did not parse. Set the date format for this source in the sidebar.');
    }
    if (summaryRows) {
      out.meta.errors.push('Sheet "' + src.name + '": ' + summaryRows +
        ' summary/total row(s) skipped.');
    }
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

// Campaign metadata that is never a report dimension. "Campaign state" and
// "Ad group state" are delivery statuses; matching them as geo classified whole
// ads exports as breakdowns, and a breakdown's spend reaches no KPI.
var NON_DIMENSION_RE = /\b(state|status|budget|bid|type|objective|delivery|currency|id|label)\b/i;

// Whole-header dimension names, used for auto-detection where a wrong guess is
// expensive. Substring matching is not safe here: every ad platform ships
// campaign-level columns whose names contain a dimension word.
// Indonesian header names sit alongside the English ones: the product's main
// market exports its reports in Bahasa Indonesia, and those tabs used to fall
// through to the "other" kind with no section to render them.
var BREAKDOWN_DIMENSIONS = [
  {kind: 'gender', re: /^(gender|sex|jenis kelamin|kelamin)$/},
  {kind: 'age', re: /^(age|age group|age range|age bracket|umur|usia|kelompok umur|rentang usia)$/},
  {kind: 'device', re: /^(device|device type|device platform|device category|os|operating system|platform \(device\)|impression device|perangkat|peranti|jenis perangkat)$/},
  {kind: 'placement', re: /^(placement|ad placement|position|network|publisher platform|platform position|penempatan|posisi)$/},
  // Sits before creative so a tab carrying both Platform and Ad name resolves
  // the segment column rather than the ad level.
  {kind: 'platform', re: /^(platform|publisher_platform|platform \(publisher\))$/},
  {kind: 'creative', re: /^(ad name|ad|creative|creative name|asset|asset name|nama iklan|iklan|kreatif)$/},
  {kind: 'geo', re: /^(country|country\/region|country \/ region|region|province|state|city|geo|geography|location|dma|dma region|metro|metro area|provinsi|wilayah|daerah|kota|negara|lokasi)$/}
];

// Strict: every header that is a dimension name in full, in header order.
// A tab can carry more than one. Meta ships Age and Gender in one export and
// Platform and Placement in another, and returning only the first match meant
// the second dimension was silently discarded.
function breakdownDimHeaders_(headers) {
  var found = [];
  var seenKind = {};
  for (var i = 0; i < headers.length; i++) {
    var h = String(headers[i] || '').trim().toLowerCase();
    if (!h || NON_DIMENSION_RE.test(h)) continue;
    for (var j = 0; j < BREAKDOWN_DIMENSIONS.length; j++) {
      if (BREAKDOWN_DIMENSIONS[j].re.test(h)) {
        var kind = BREAKDOWN_DIMENSIONS[j].kind;
        if (!seenKind[kind]) {
          seenKind[kind] = 1;
          found.push({header: headers[i], kind: kind});
        }
        break;
      }
    }
  }
  return found;
}

// The single best dimension for a tab: the first segment column, falling back to
// the ad level only when there is no segment. Callers that can handle more than
// one dimension use breakdownDimHeaders_ instead.
function breakdownDimHeader_(headers) {
  var all = breakdownDimHeaders_(headers);
  if (!all.length) return null;
  for (var i = 0; i < all.length; i++) {
    if (all[i].kind !== 'creative') return all[i];
  }
  return all[0];
}

// Loose: only for a column the buyer has explicitly designated as the dimension
// in the sidebar, where the intent is already known and a near match is useful.
function detectBreakdownKind_(header) {
  var h = String(header || '').trim().toLowerCase();
  if (!h) return 'other';
  var strict = breakdownDimHeader_([h]);
  if (strict) return strict.kind;
  if (NON_DIMENSION_RE.test(h)) return 'other';
  if (/gender|sex|jenis kelamin/.test(h)) return 'gender';
  if (/\bage\b|\bumur\b|\busia\b/.test(h)) return 'age';
  if (/device|operating system|perangkat|peranti/.test(h)) return 'device';
  if (/placement|position|publisher platform|penempatan|posisi/.test(h)) return 'placement';
  if (/ad name|creative|asset|nama iklan|kreatif/.test(h)) return 'creative';
  if (/country|region|province|city|geo|location|dma|metro|provinsi|wilayah|daerah|kota|negara|lokasi/.test(h)) return 'geo';
  if (/platform/.test(h)) return 'platform';
  return 'other';
}

// Unique campaign names from configured ads sources (sidebar previews:
// naming convention builder, goal rule matching, AI classification).
function getCampaignSamples(limit) {
  var config = getConfig();
  if (!config || !config.sources) return [];
  return campaignSamplesFrom_(config.sources, limit || 2000);
}

// Distinct campaign names across a source list. Scans the campaign column of
// EVERY source that maps one (ads, mmp, web, store, breakdown), so
// naming-convention and goal rules cover all datasets, not just the ad platforms.
function campaignSamplesFrom_(sources, limit) {
  limit = limit || 2000;
  var seen = {};
  var names = [];
  (sources || []).forEach(function(src) {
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

// A tab can carry more than one report dimension. Meta ships Age and Gender in
// one export and Platform and Placement in another, and a single source can name
// only one dimension column, so a tab like that becomes one source per dimension.
//
// It also fixes a worse case. An ads export segmented by a dimension is a
// breakdown of another tab's numbers, not an independent ads tab. A workbook
// holding a campaign-level export plus one tab each for platform, region and
// demographics read every tab as ads, so the same spend reached the KPIs once per
// tab. Segmented ads tabs are rewritten to breakdown sources.
//
// That rewrite only runs when a clean campaign-level tab of the same platform
// survives to carry the KPIs. With no such tab, leaving the sources as ads is
// wrong about the breakdowns but still shows real totals, which beats a dashboard
// with no numbers at all.
function splitMultiDimSources_(sources) {
  var cleanByPlatform = {};
  sources.forEach(function(src) {
    if ((src.sourceType || 'ads') !== 'ads') return;
    // Creative is the ad level of an ads export, not a segment of it.
    if (!segmentDims_(src.headers).length) cleanByPlatform[src.platform] = 1;
  });

  var out = [];
  sources.forEach(function(src) {
    var type = src.sourceType || 'ads';
    if (type !== 'ads' && type !== 'breakdown') { out.push(src); return; }
    var segs = segmentDims_(src.headers);
    if (!segs.length) { out.push(src); return; }
    if (type === 'ads' && !cleanByPlatform[src.platform]) { out.push(src); return; }
    // A breakdown source is the finished product of this rewrite when its mapped
    // dimension column is one of the tab's segments AND its kind is that
    // segment's kind. Both halves matter. The function runs again on every load
    // over a saved config, so testing the column alone re-split an age-and-gender
    // tab into four sources each time, two of which dedupeSources_ then rejected
    // as duplicates. Testing only the single-segment case let a platform and
    // placement tab through with kind "platform" against a Placement column, and
    // the nesting that the Platform Mix cards read was silently dropped.
    if (type === 'breakdown') {
      var mapped = (src.columnMap || {}).dimension;
      var settled = false;
      segs.forEach(function(d) {
        if (d.header === mapped && d.kind === src.breakdownKind) settled = true;
      });
      if (settled) { out.push(src); return; }
    }

    var cm = detectColumnMap_(src.headers, 'breakdown');
    if (!cm.dimension && !cm.cost && !cm.impressions && !cm.clicks) { out.push(src); return; }

    // Placement nests inside Platform, so that pair is one source carrying both
    // levels rather than two unrelated ones.
    var kinds = segs.map(function(d) { return d.kind; });
    var nests = kinds.indexOf('placement') !== -1 && kinds.indexOf('platform') !== -1;
    var emit = nests ? segs.filter(function(d) { return d.kind !== 'platform'; }) : segs;

    emit.forEach(function(d) {
      var map = {};
      Object.keys(cm).forEach(function(k) { map[k] = cm[k]; });
      map.dimension = d.header;
      map.subDimension = null;
      if (nests && d.kind === 'placement') {
        segs.forEach(function(s) { if (s.kind === 'platform') map.subDimension = s.header; });
      }
      out.push({
        name: src.name, sourceType: 'breakdown', platform: src.platform,
        dateFormat: 'auto', columnMap: map, extraMetrics: [], eventFilter: null,
        conversionRouting: true, breakdownKind: d.kind, headers: src.headers
      });
    });
  });
  return out;
}

// Report dimensions on a tab, excluding the ad level.
function segmentDims_(headers) {
  return breakdownDimHeaders_(headers || []).filter(function(d) {
    return d.kind !== 'creative';
  });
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
      conversionRouting: true, breakdownKind: det.breakdownKind || null,
      headers: det.headers || []
    });
  });
  sources = splitMultiDimSources_(sources);
  sources.forEach(function(src) { delete src.headers; });
  if (!sources.length) return null;
  // Read the separator off the campaign names rather than assuming "_", so the
  // naming-convention dimensions have something real to split on.
  var naming = defaultNaming(); // ConfigService.gs
  naming.delimiter = detectDelimiter_(campaignSamplesFrom_(sources, 400));
  return {
    sources: sources,
    groupingSheet: grouping,
    naming: naming,
    customMetrics: [],
    display: {
      brandName: 'Ad Performance', accentColor: '#00D9A3', currency: 'Rp',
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
    // A lead-gen export names its result rather than calling it "conversions".
    conversions: [/^conversions$/i, /^total conversions$/i, /^results$/i,
                  /^website leads$/i, /^on-facebook leads$/i, /^leads$/i],
    revenue:     [/^revenue$/i, /conversion value/i],
    reach:       [/^reach$/i, /^people reached$/i],
    landingViews: [/^landing page views$/i, /^landing page view$/i],
    // Meta splits one campaign's outcome across several columns; all of them sum
    // into one result figure client side.
    conversions2: [/^website contacts$/i, /^contacts$/i],
    conversions3: [/^messaging conversations started$/i, /^conversations started$/i,
                   /^new messaging connections$/i]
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
    // The dimension column: geo, age, gender, device, placement, platform or
    // creative. Creative sits last on purpose. A Meta breakdown export carries
    // "Ad name" beside the real segment column, and when creative was tried
    // first a regional export mapped its dimension to the ad name instead.
    dimension:   [/^age$|age ?group|age ?range|^umur$|^usia$/i, /gender|^sex$|jenis kelamin/i,
                  /^device$|device type|^os$|operating system|^perangkat$/i,
                  /placement|^position$|publisher platform|network|^penempatan$/i,
                  /country|region|province|state|^city$|geo|location|dma|metro|^provinsi$|^wilayah$|^kota$/i,
                  /^platform$/i,
                  /^ad name$|^creative( name)?$|asset name|^nama iklan$/i],
    // The outer level when the pair nests, as Placement does inside Platform.
    // Tried after dimension, so a platform-only tab maps Platform as its
    // dimension and leaves this empty.
    subDimension: [/^platform$|^publisher platform$/i],
    // Matches the ads patterns: Meta writes the currency into the header
    // ("Amount spent (IDR)"), so this cannot be fully anchored.
    cost:        [/^cost$/i, /^spend$/i, /^total spent$/i, /amount spent|media cost/i],
    impressions: [/^impressions?$/i],
    reach:       [/^reach$/i],
    clicks:      [/^link clicks$/i, /^clicks$/i, /^taps$/i],
    engagements: [/^post engagements$/i, /^engagements?$/i, /^post reactions$/i],
    // Lead-gen exports spread results over several columns; all three sum into
    // one conversions figure client side.
    conversions:  [/^conversions$/i, /^results$/i, /^purchases$/i, /^website leads$/i, /^leads$/i],
    conversions2: [/^website contacts$/i, /^contacts$/i],
    conversions3: [/^messaging conversations started$/i, /^conversations started$/i],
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
  // placement/platform/creative/geo) alongside metrics, but not a store or
  // analytics tab.
  var hasBreakdownMetric = has(/^cost$|^spend$|^amount spent$|^total spent$|^impressions?$|^clicks$|^link clicks$/i);
  // Roles a breakdown export cannot carry (SOURCE_ROLES.breakdown has no place
  // for them). Their presence means this is a campaign-level ads tab that
  // happens to include a dimension column, and routing it to breakdown would
  // drop its spend out of every KPI, funnel, table and alert.
  //
  // Reach, frequency and engagements used to sit in this list. Breakdown now
  // carries reach and engagements and derives frequency, and keeping them here
  // classified every Meta demographic export as a campaign-level ads tab. When
  // a workbook held one such tab per breakdown, all of them were read as ads and
  // the same spend landed in the KPIs once per tab.
  var hasAdsOnlyRole = has(/^(ad set name|ad group name|installs?|app installs|purchases?|results|video views|thruplay)$/i);
  var dim = hasBreakdownMetric && !hasAdsOnlyRole ? breakdownDimHeader_(headers) : null;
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
    // Mirrors ENTRY_FIELDS in dashboard.html. A field the tab does not map is
    // skipped below, so listing one costs nothing where it is absent.
    ['impressions', 'reach', 'clicks', 'landingViews', 'cost', 'conversions', 'revenue'].forEach(function(field) {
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
