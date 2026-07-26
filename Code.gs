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
  try {
    PropertiesService.getUserProperties().setProperty('biutydash_ai', JSON.stringify(settings));
  } catch (e) {
    throw wrapStorageError_(e); // defined in ConfigService.gs
  }
}

function getAISettings() {
  var raw;
  try {
    raw = PropertiesService.getUserProperties().getProperty('biutydash_ai');
  } catch (e) {
    throw wrapStorageError_(e);
  }
  if (!raw) return null;
  return JSON.parse(raw);
}

// Lets the dashboard know whether AI insights are available, without ever
// sending the API key to the client.
function hasAISettings() {
  var s = getAISettings();
  return !!(s && s.endpoint && s.apiKey);
}

function askAI(question, contextData, mode) {
  var settings = getAISettings();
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
    var body = {
      model: settings.model,
      temperature: 0.2,
      max_tokens: mode === 'json' ? 900 : 600,
      stream: false, // some OpenAI-compatible endpoints stream by default; we want one JSON body
      messages: [
        {role: 'system', content: system},
        {role: 'user', content: question + '\n\nData context (JSON):\n' + JSON.stringify(contextData)}
      ]
    };
    var response = UrlFetchApp.fetch(settings.endpoint, {
      method: 'post',
      contentType: 'application/json',
      headers: {'Authorization': 'Bearer ' + settings.apiKey},
      payload: JSON.stringify(body),
      muteHttpExceptions: true
    });
    var code = response.getResponseCode();
    var text = response.getContentText();
    if (code < 200 || code >= 300) {
      return 'Error: AI endpoint returned HTTP ' + code + ' - ' + text.substring(0, 200);
    }
    var content = parseModelResponse_(text);
    if (content !== null && content !== '') return content;
    return 'Error: Unexpected response format - ' + text.substring(0, 200);
  } catch (e) {
    return 'Error: ' + e.message;
  }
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
  var settings = getAISettings();
  if (!settings || !settings.endpoint || !settings.apiKey) {
    return {error: 'AI settings not configured. Set endpoint and API key first.'};
  }
  var prompt = 'Classify each ad campaign name into exactly one goal from this list: ' +
    goalLabels.join(', ') +
    '.\nReply ONLY with a JSON object mapping each campaign name to its goal, no other text.\n\nCampaign names:\n' +
    campaignNames.map(function(c) { return '- ' + c; }).join('\n');
  try {
    var response = UrlFetchApp.fetch(settings.endpoint, {
      method: 'post',
      contentType: 'application/json',
      headers: {'Authorization': 'Bearer ' + settings.apiKey},
      payload: JSON.stringify({
        model: settings.model,
        temperature: 0,
        stream: false,
        messages: [
          {role: 'system', content: 'You classify ad campaigns by their goal based on naming conventions. Answer with pure JSON only.'},
          {role: 'user', content: prompt}
        ]
      }),
      muteHttpExceptions: true
    });
    if (response.getResponseCode() < 200 || response.getResponseCode() >= 300) {
      return {error: 'AI endpoint returned HTTP ' + response.getResponseCode()};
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
