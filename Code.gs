// Biuty Dash - Google Sheets Ad Dashboard Add-on
// Entry points: menu, UI launchers, HTML templating, AI proxy.
// Data processing lives in DataService.gs; config storage in ConfigService.gs.

var BIUTYDASH_VERSION = '1.0.0';
// Optional: URL of a public JSON file like {"latest":"1.1.0"} used to tell
// buyers a newer build exists. Leave empty to disable the check.
var UPDATE_INFO_URL = '';

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('Biuty Dash')
    .addItem('Open Sidebar', 'showSidebar')
    .addItem('Open Dashboard', 'showDashboard')
    .addItem('Insert Demo Data', 'insertDemoData')
    .addItem('AI Settings', 'showAISettings')
    .addToUi();
}

// Compares this copy's version against the published one. Silent on any error.
function getUpdateInfo() {
  if (!UPDATE_INFO_URL) return {updateAvailable: false, current: BIUTYDASH_VERSION};
  try {
    var json = JSON.parse(UrlFetchApp.fetch(UPDATE_INFO_URL, {muteHttpExceptions: true}).getContentText());
    var latest = String(json.latest || '');
    var newer = latest && latest.localeCompare(BIUTYDASH_VERSION, undefined, {numeric: true}) > 0;
    return {updateAvailable: newer, latest: latest, current: BIUTYDASH_VERSION};
  } catch (e) {
    return {updateAvailable: false, current: BIUTYDASH_VERSION};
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
    .setTitle('Biuty Dash')
    .setWidth(320);
  SpreadsheetApp.getUi().showSidebar(html);
}

function showDashboard() {
  var html = HtmlService.createTemplateFromFile('dashboard').evaluate()
    .setWidth(1400)
    .setHeight(900);
  SpreadsheetApp.getUi().showModelessDialog(html, 'Biuty Dash');
}

function showAISettings() {
  var html = HtmlService.createHtmlOutputFromFile('setApiKey')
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
    if (code < 200 || code >= 300) {
      return 'Error: AI endpoint returned HTTP ' + code + ' - ' + response.getContentText().substring(0, 200);
    }
    var json = JSON.parse(response.getContentText());
    if (json.choices && json.choices[0] && json.choices[0].message) {
      return json.choices[0].message.content;
    }
    return 'Error: Unexpected response format - ' + response.getContentText().substring(0, 200);
  } catch (e) {
    return 'Error: ' + e.message;
  }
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
        messages: [
          {role: 'system', content: 'You classify ad campaigns by their goal based on naming conventions. Answer with pure JSON only.'},
          {role: 'user', content: prompt}
        ]
      }),
      muteHttpExceptions: true
    });
    var json = JSON.parse(response.getContentText());
    if (json.choices && json.choices[0] && json.choices[0].message) {
      var text = json.choices[0].message.content.replace(/^```(json)?|```$/g, '').trim();
      return JSON.parse(text);
    }
    return {error: 'Unexpected response format'};
  } catch (e) {
    return {error: e.message};
  }
}
