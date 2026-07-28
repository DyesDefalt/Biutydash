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

function defaultNaming() {
  return {
    delimiter: '_',
    dimensions: [],
    goalRules: [
      {pattern: 'Purchase', goal: 'Purchase'},
      {pattern: 'Log In|Login', goal: 'Login'},
      {pattern: 'Install|CPI', goal: 'Install'},
      {pattern: 'Click|CPC', goal: 'Clicks'},
      {pattern: 'View|CPV', goal: 'Views'},
      {pattern: 'Reach|CPM', goal: 'Reach'}
    ]
  };
}
