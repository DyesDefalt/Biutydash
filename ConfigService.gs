// Databridge Dash - Config storage.
// Document Properties cap each value at ~9KB, so the config JSON is chunked
// across biutydash_cfg_0..n with a chunk count in biutydash_cfg_meta.
// The biutydash_* property keys predate the Databridge Dash rebrand and stay
// unchanged on purpose: they are invisible to users, and renaming them would
// orphan the saved config of every existing install.

var CFG_PREFIX = 'biutydash_cfg_';
var CFG_META = 'biutydash_cfg_meta';
var CFG_LEGACY = 'biutydash_config';
var CFG_CHUNK_SIZE = 8000;
var CONFIG_CORRUPT_PREFIX = 'Config unreadable: ';

// PropertiesService PERMISSION_DENIED almost always means the OAuth grant is
// missing/stale or the browser is signed into multiple Google accounts.
function wrapStorageError_(e) {
  if (/PERMISSION_DENIED|storage/i.test(e.message || '')) {
    return new Error(
      'Storage access denied. Fix: (1) open Extensions > Apps Script, select any function ' +
      '(e.g. getConfig) and press Run once to re-authorize. (2) If this browser is signed ' +
      'into several Google accounts, open the sheet in a window with only the owning account. ' +
      '(Original: ' + e.message + ')');
  }
  return e;
}

function saveConfig(config) {
  if (!config || typeof config !== 'object') {
    throw new Error('saveConfig() needs a config object (it is called by the sidebar). To test permissions from the editor, run authorize() instead.');
  }
  try {
    return saveConfig_(config);
  } catch (e) {
    throw wrapStorageError_(e);
  }
}

function saveConfig_(config) {
  var props = PropertiesService.getDocumentProperties();
  var json = JSON.stringify(config);

  // Clear old chunks
  var meta = props.getProperty(CFG_META);
  if (meta) {
    var oldCount = parseInt(JSON.parse(meta).chunks, 10) || 0;
    for (var i = 0; i < oldCount; i++) props.deleteProperty(CFG_PREFIX + i);
  }
  props.deleteProperty(CFG_LEGACY);

  var chunks = [];
  for (var p = 0; p < json.length; p += CFG_CHUNK_SIZE) {
    chunks.push(json.substring(p, p + CFG_CHUNK_SIZE));
  }
  var payload = {};
  payload[CFG_META] = JSON.stringify({chunks: chunks.length, savedAt: new Date().toISOString()});
  for (var c = 0; c < chunks.length; c++) payload[CFG_PREFIX + c] = chunks[c];
  props.setProperties(payload);
  return true;
}

function getConfig() {
  try {
    return getConfig_();
  } catch (e) {
    throw wrapStorageError_(e);
  }
}

function getConfig_() {
  var props = PropertiesService.getDocumentProperties();
  var meta = props.getProperty(CFG_META);
  if (meta) {
    var count = parseInt(JSON.parse(meta).chunks, 10) || 0;
    var parts = [];
    for (var i = 0; i < count; i++) {
      parts.push(props.getProperty(CFG_PREFIX + i) || '');
    }
    try {
      return JSON.parse(parts.join(''));
    } catch (e) {
      // Must not read as "no config": the caller would auto-configure and
      // overwrite a saved config that is present but unreadable.
      throw new Error(CONFIG_CORRUPT_PREFIX +
        'Saved settings could not be read (' + count + ' chunk(s), ' +
        parts.join('').length + ' characters). Nothing was changed. Re-save from the ' +
        'sidebar to rebuild them, or contact support before reconfiguring.');
    }
  }
  // Legacy single-key config (v2 pre-rebuild): migrate shape on read.
  var raw = props.getProperty(CFG_LEGACY);
  if (!raw) return null;
  try {
    return migrateLegacyConfig(JSON.parse(raw));
  } catch (e) {
    throw new Error(CONFIG_CORRUPT_PREFIX +
      'Saved settings from an earlier version could not be read. Nothing was changed. ' +
      'Re-save from the sidebar to rebuild them.');
  }
}

// True when getConfig() failed because stored settings exist but are unreadable,
// as opposed to there being no settings at all.
function isConfigCorrupt_(e) {
  return !!e && String(e.message || e).indexOf(CONFIG_CORRUPT_PREFIX) === 0;
}

// Old shape: {sheets:[{name,platform,columnMap}], display:{brandName,accentColor,metrics}}
function migrateLegacyConfig(old) {
  if (!old) return null;
  if (old.sources) return old; // already new shape
  var sources = (old.sheets || []).map(function(s) {
    return {
      name: s.name,
      sourceType: 'ads',
      platform: s.platform || 'Custom',
      dateFormat: 'auto',
      columnMap: s.columnMap || {},
      extraMetrics: [],
      conversionRouting: true
    };
  });
  var display = old.display || {};
  return {
    sources: sources,
    groupingSheet: null,
    naming: defaultNaming(),
    customMetrics: [],
    display: {
      brandName: display.brandName || old.brandName || 'Ad Performance',
      accentColor: display.accentColor || old.accentColor || '#00D9A3',
      currency: 'Rp',
      locale: 'id-ID',
      darkDefault: true,
      visibleKpis: {},
      sections: {},
      comparePrevious: true,
      defaultDatePreset: 'all'
    },
    savedAt: old.savedAt || null
  };
}

// Rules are tried in order against the whole campaign name, so the more specific
// outcomes come first. Lead generation, messaging and traffic are here because
// they are what a campaign is usually named after outside ecommerce and apps;
// without them a whole account of "Brand Leads - Core Scaling" campaigns
// classified as Other, and the objective chart and conversion routing had
// nothing to work with.
function defaultGoalRules() {
  return [
    {pattern: 'Purchase|Sales|Checkout', goal: 'Purchase'},
    {pattern: 'Log In|Login|Sign ?up|Register', goal: 'Login'},
    {pattern: 'Install|CPI|App Promo', goal: 'Install'},
    {pattern: 'Lead|Form|Contact|CPL', goal: 'Lead'},
    {pattern: 'Whatsapp|WA|Message|Messaging|Chat|DM', goal: 'Message'},
    {pattern: 'Hiring|Recruit|Career|Loker', goal: 'Hiring'},
    {pattern: 'Traffic|Click|CPC|Landing', goal: 'Clicks'},
    {pattern: 'Engage|Interaction', goal: 'Engagement'},
    {pattern: 'View|CPV|Video', goal: 'Views'},
    {pattern: 'Reach|CPM|Awareness|Branding', goal: 'Reach'}
  ];
}

function defaultNaming() {
  return {
    delimiter: '_',
    dimensions: [],
    goalRules: defaultGoalRules()
  };
}

// Guess the separator a set of campaign names uses. The shipped default was
// always "_", so an account naming its campaigns "Brand Leads - Core Scaling -
// Jul2026" split into a single token and every naming-convention dimension read
// the whole name back.
//
// Multi-character candidates are tried first: a name containing " - " also
// contains "-", and splitting on the bare hyphen would cut "Skylar Leads - Core
// Scaling" into pieces that end in a space. A candidate has to appear in most of
// the names to win, so one oddly named campaign cannot decide it.
var DELIMITER_CANDIDATES = [' - ', ' | ', ' / ', ' :: ', '_', '|', '::'];
function detectDelimiter_(names) {
  names = (names || []).filter(function(n) { return n && String(n).trim(); });
  if (names.length < 2) return '_';
  var best = null, bestScore = 0;
  DELIMITER_CANDIDATES.forEach(function(d) {
    var inCount = 0, pieces = 0;
    names.forEach(function(n) {
      var parts = String(n).split(d);
      if (parts.length > 1) { inCount++; pieces += parts.length - 1; }
    });
    var coverage = inCount / names.length;
    if (coverage < 0.6) return;
    // Coverage decides; piece count only breaks ties, so a separator present in
    // every name beats one that appears many times in a few names.
    var score = coverage * 100 + pieces / names.length;
    if (score > bestScore) { bestScore = score; best = d; }
  });
  return best || '_';
}
