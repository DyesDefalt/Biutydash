// Databridge Dash - Google Sheets Ad Dashboard Add-on. A DataBridge.id product.
// Entry points: menu, UI launchers, HTML templating, AI proxy.
// Data processing lives in DataService.gs; config storage in ConfigService.gs.

var DATABRIDGE_DASH_VERSION = '2.0.0';
// Optional: URL of a public JSON file like {"latest":"1.1.0"} used to tell
// buyers a newer build exists. Leave empty to disable the check.
var UPDATE_INFO_URL = '';

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('Databridge Dash')
    .addItem('Open Sidebar', 'showSidebar')
    .addItem('Open Dashboard', 'showDashboard')
    .addItem('Insert Demo Data', 'insertDemoData')
    .addItem('AI Settings', 'showAISettings')
    .addToUi();
}

// Compares this copy's version against the published one. Silent on any error.
function getUpdateInfo() {
  if (!UPDATE_INFO_URL) return {updateAvailable: false, current: DATABRIDGE_DASH_VERSION};
  try {
    var json = JSON.parse(UrlFetchApp.fetch(UPDATE_INFO_URL, {muteHttpExceptions: true}).getContentText());
    var latest = String(json.latest || '');
    var newer = latest && latest.localeCompare(DATABRIDGE_DASH_VERSION, undefined, {numeric: true}) > 0;
    return {updateAvailable: newer, latest: latest, current: DATABRIDGE_DASH_VERSION};
  } catch (e) {
    return {updateAvailable: false, current: DATABRIDGE_DASH_VERSION};
  }
}

// Run this ONCE from the Apps Script editor (select "authorize" in the toolbar
// dropdown, press Run) to grant and verify every permission the add-on needs.
// It exercises the spreadsheet + both property stores and logs the result.
function authorize() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var doc = PropertiesService.getDocumentProperties();
  doc.setProperty('biutydash_auth_check', 'ok');
  doc.deleteProperty('biutydash_auth_check');
  var usr = PropertiesService.getUserProperties();
  usr.setProperty('biutydash_auth_check', 'ok');
  usr.deleteProperty('biutydash_auth_check');
  var email = '';
  try { email = Session.getActiveUser().getEmail(); } catch (e) {}
  var msg = 'Authorization OK' + (email ? ' for ' + email : '') +
    '. Spreadsheet "' + ss.getName() + '" (' + ss.getSheets().length + ' tabs), storage read/write OK.';
  Logger.log(msg);
  return msg;
}

// Used inside HTML templates: <?!= include('js_shared') ?>
function include(filename) {
  if (!filename) {
    throw new Error('include() is only called by the HTML templates. To test permissions from the editor, run authorize() instead.');
  }
  return HtmlService.createHtmlOutputFromFile(filename).getContent();
}

function showSidebar() {
  var html = HtmlService.createTemplateFromFile('sidebar').evaluate()
    .setTitle('Databridge Dash')
    .setWidth(320);
  SpreadsheetApp.getUi().showSidebar(html);
}

function showDashboard() {
  var html = HtmlService.createTemplateFromFile('dashboard').evaluate()
    .setWidth(1400)
    .setHeight(900);
  SpreadsheetApp.getUi().showModelessDialog(html, 'Databridge Dash');
}

function showAISettings() {
  var html = HtmlService.createTemplateFromFile('setApiKey').evaluate()
    .setWidth(450)
    .setHeight(500);
  SpreadsheetApp.getUi().showModalDialog(html, 'AI Settings');
}

// --- AI Settings & Chat (BYOK, any OpenAI-compatible endpoint) ---

function saveAISettings(settings) {
  if (!settings || typeof settings !== 'object') {
    throw new Error('saveAISettings() needs a settings object (it is called by the AI Settings dialog). To test permissions from the editor, run authorize() instead.');
  }
  // apiKey null means "keep the stored key": the dialog shows a mask rather
  // than the real key, so an untouched field must not blank it.
  var next = {
    endpoint: settings.endpoint || '',
    model: settings.model || '',
    apiKey: settings.apiKey === null || settings.apiKey === undefined
      ? ((getAISettings_() || {}).apiKey || '')
      : settings.apiKey
  };
  try {
    PropertiesService.getUserProperties().setProperty('biutydash_ai', JSON.stringify(next));
  } catch (e) {
    throw wrapStorageError_(e); // defined in ConfigService.gs
  }
}

// Server-side only: the return value carries the key in clear text. Anything
// reachable from an HTML template must call getAISettingsForClient() instead.
function getAISettings_() {
  var raw;
  try {
    raw = PropertiesService.getUserProperties().getProperty('biutydash_ai');
  } catch (e) {
    throw wrapStorageError_(e);
  }
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch (e2) {
    // A corrupt property used to throw out of here and break the dashboard's
    // AI probe, which has no failure handler. Treat it as "not configured".
    return null;
  }
}

// What the AI Settings dialog is allowed to read back. The key is replaced with
// a mask so the dialog can show that one is stored without receiving it: every
// HTML surface in the add-on can call any global, so returning the real key
// here would expose it far more widely than the dialog that asked for it.
function getAISettingsForClient() {
  var s = getAISettings_();
  if (!s) return null;
  return {
    endpoint: s.endpoint || '',
    model: s.model || '',
    apiKeySet: !!s.apiKey,
    apiKeyMask: s.apiKey ? '••••••••' + String(s.apiKey).slice(-4) : ''
  };
}

// Lets the dashboard know whether AI insights are available, without ever
// sending the API key to the client.
function hasAISettings() {
  var s = getAISettings_();
  return !!(s && s.endpoint && s.apiKey);
}

// Anthropic and OpenAI-compatible endpoints disagree on auth header, system
// prompt placement and token-limit field. The response parser already handled
// both shapes, but every request was built OpenAI-style, so an Anthropic
// endpoint could never authenticate. Detect from the endpoint URL.
function aiProvider_(endpoint) {
  var url = String(endpoint || '').toLowerCase();
  if (url.indexOf('anthropic.com') !== -1 || /\/v1\/messages\b/.test(url)) return 'anthropic';
  return 'openai';
}

// OpenAI's reasoning-model families reject max_tokens and any non-default
// temperature; the older chat families require max_tokens.
function isReasoningModel_(model) {
  return /^(o\d|gpt-5|gpt-6)/i.test(String(model || '').replace(/^.*\//, ''));
}

// One request shape per provider, shared by askAI and aiClassifyGoals.
function buildAIRequest_(settings, system, userContent, maxTokens, temperature) {
  var provider = aiProvider_(settings.endpoint);
  var body, headers;
  if (provider === 'anthropic') {
    headers = {'x-api-key': settings.apiKey, 'anthropic-version': '2023-06-01'};
    body = {
      model: settings.model,
      max_tokens: maxTokens,
      system: system,               // top-level, not a message
      stream: false,
      messages: [{role: 'user', content: userContent}]
    };
    if (temperature !== null) body.temperature = temperature;
  } else {
    headers = {'Authorization': 'Bearer ' + settings.apiKey};
    body = {
      model: settings.model,
      stream: false,
      messages: [
        {role: 'system', content: system},
        {role: 'user', content: userContent}
      ]
    };
    if (isReasoningModel_(settings.model)) {
      body.max_completion_tokens = maxTokens;
    } else {
      body.max_tokens = maxTokens;
      if (temperature !== null) body.temperature = temperature;
    }
  }
  return {
    method: 'post',
    contentType: 'application/json',
    headers: headers,
    payload: JSON.stringify(body),
    muteHttpExceptions: true
  };
}

function askAI(question, contextData, mode) {
  var settings = getAISettings_();
  if (!settings || !settings.endpoint || !settings.apiKey) {
    return 'Error: AI settings not configured. Set endpoint and API key first.';
  }

  // Strict grounding: answer only from the supplied numbers, never invent, stay
  // brief. This is what keeps the analysis specific and free of hallucination.
  var system = 'You are a performance-marketing analyst embedded in a dashboard. ' +
    'Answer ONLY from the numbers in the provided data context. Do not use outside knowledge, ' +
    'do not invent figures, campaigns, or segments that are not present. If the data does not ' +
    'support an answer, say so plainly. Be concise and specific, cite the actual numbers, and ' +
    'reference campaigns, platforms or segments by their names. Currency and metrics are already ' +
    'computed for you; treat ratios (CTR, ROAS, CPC) as given and never re-derive them wrongly.';
  if (mode === 'json') {
    system += ' Return STRICT JSON only, with no prose and no code fences.';
  }

  try {
    var userContent = question + '\n\nData context (JSON):\n' + JSON.stringify(contextData);
    var request = buildAIRequest_(settings, system, userContent, mode === 'json' ? 900 : 600, 0.2);
    var response = UrlFetchApp.fetch(settings.endpoint, request);
    var code = response.getResponseCode();
    var text = response.getContentText();
    if (code < 200 || code >= 300) {
      return 'Error: AI endpoint returned HTTP ' + code + '. ' + aiErrorDetail_(text);
    }
    var content = parseModelResponse_(text);
    if (content !== null && content !== '') return content;
    return 'Error: Unexpected response format. ' + aiErrorDetail_(text);
  } catch (e) {
    return 'Error: ' + e.message;
  }
}

// Endpoint error bodies can carry request ids, org names and echoed prompt
// text. Surface the provider's message when there is one, and never more than
// a short excerpt of an unrecognized body.
function aiErrorDetail_(text) {
  var parsed = safeJsonParse_(text);
  var err = parsed && parsed.error;
  if (err) {
    var msg = typeof err === 'string' ? err : err.message;
    if (msg) return String(msg).substring(0, 200);
  }
  return String(text || '').replace(/\s+/g, ' ').trim().substring(0, 120);
}

// Extract the assistant text from an OpenAI-compatible response in ANY framing:
// a single JSON body, a Server-Sent-Events stream ("data: {...}" lines), or
// concatenated / newline-delimited JSON objects. Some gateways (e.g. auto-router
// models) stream by default and vary the framing per call, which is what caused
// "Unexpected token 'd'..." and "Unexpected non-whitespace character after JSON".
// Every JSON.parse here is guarded, so this never throws.
function parseModelResponse_(text) {
  if (!text) return null;

  // 1. Whole body is one JSON object.
  var whole = contentFromObj_(safeJsonParse_(text));
  if (whole != null && whole !== '') return whole;

  // 2/3. Stream or concatenated objects: pull every balanced {...}, aggregate
  // streamed delta pieces, and remember the last complete message/content.
  var objs = scanJsonObjects_(text);
  var streamed = '';
  var lastComplete = null;
  for (var i = 0; i < objs.length; i++) {
    var o = objs[i];
    if (o.choices && o.choices[0] && o.choices[0].delta && o.choices[0].delta.content != null) {
      streamed += o.choices[0].delta.content;
    } else if (o.delta && o.delta.text != null) {
      streamed += o.delta.text; // Anthropic-style stream event
    } else {
      var c = contentFromObj_(o);
      if (c != null && c !== '') lastComplete = c;
    }
  }
  if (streamed) return streamed;
  if (lastComplete != null) return lastComplete;
  return null;
}

function safeJsonParse_(s) {
  try { return JSON.parse(s); } catch (e) { return null; }
}

// Pull assistant text out of a single (non-streamed) response object.
function contentFromObj_(o) {
  if (!o) return null;
  if (o.choices && o.choices[0]) {
    var m = o.choices[0].message;
    if (m && m.content != null) return m.content;
    if (o.choices[0].text != null) return o.choices[0].text;
  }
  if (o.content && o.content[0] && o.content[0].text != null) return o.content[0].text; // Anthropic
  return null;
}

// Scan a string for top-level balanced {...} JSON objects (ignoring braces inside
// strings), parse each safely, and return the ones that parsed. Handles SSE
// "data:" prefixes, NDJSON, and directly concatenated objects uniformly.
function scanJsonObjects_(text) {
  var out = [];
  var depth = 0, start = -1, inStr = false, esc = false;
  for (var i = 0; i < text.length; i++) {
    var ch = text.charAt(i);
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') { inStr = true; continue; }
    if (ch === '{') { if (depth === 0) start = i; depth++; }
    else if (ch === '}') {
      depth--;
      if (depth === 0 && start !== -1) {
        var obj = safeJsonParse_(text.substring(start, i + 1));
        if (obj) out.push(obj);
        start = -1;
      }
      if (depth < 0) depth = 0;
    }
  }
  return out;
}

// Classify campaign names that no goal rule matched, using the configured AI.
// Returns {campaignName: goal} or an {error} object.
function aiClassifyGoals(campaignNames, goalLabels) {
  var settings = getAISettings_();
  if (!settings || !settings.endpoint || !settings.apiKey) {
    return {error: 'AI settings not configured. Set endpoint and API key first.'};
  }
  if (!campaignNames || !campaignNames.length) return {};
  var labels = (goalLabels || []).join(', ');
  var prompt = 'Classify each ad campaign name into exactly one goal from this list: ' +
    labels +
    '.\nReply ONLY with a JSON object mapping each campaign name to its goal, no other text.\n\nCampaign names:\n' +
    campaignNames.map(function(c) { return '- ' + c; }).join('\n');
  try {
    var request = buildAIRequest_(settings,
      'You classify ad campaigns by their goal based on naming conventions. Answer with pure JSON only.',
      prompt, 1500, 0);
    var response = UrlFetchApp.fetch(settings.endpoint, request);
    if (response.getResponseCode() < 200 || response.getResponseCode() >= 300) {
      return {error: 'AI endpoint returned HTTP ' + response.getResponseCode() + '. ' +
                     aiErrorDetail_(response.getContentText())};
    }
    var content = parseModelResponse_(response.getContentText());
    if (content == null) return {error: 'Unexpected response format'};
    var body = content.replace(/```(json)?/gi, '').replace(/```/g, '').trim();
    var s = body.indexOf('{'), e2 = body.lastIndexOf('}');
    if (s >= 0 && e2 >= 0) body = body.substring(s, e2 + 1);
    return JSON.parse(body);
  } catch (e) {
    return {error: e.message};
  }
}
