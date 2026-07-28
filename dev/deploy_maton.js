// Dev-only: deploy the Databridge Dash Apps Script project into a Google Sheet via
// the Maton API gateway (https://api.maton.ai). Never shipped to buyers.
//
// Auth: set MATON_API_KEY (or the legacy MATON_KEY) to your Maton key. The key
// is read from the environment only. Never commit, log, or paste it.
// One-time setup: `maton connection create google-apps-script` and authorize
// the Google account that owns the target sheet (see dev/README-DEV.md).
//
// Usage:
//   MATON_API_KEY=... node dev/deploy_maton.js --parent <spreadsheetId>   # create bound script + push
//   MATON_API_KEY=... node dev/deploy_maton.js --script <scriptId>        # push to existing script
//   node dev/deploy_maton.js --dry-run                                    # build & validate payload only (no key/network)
//
// Note: this pushes code only. Remote execution via the Apps Script API
// (scripts.run) is intentionally not used: a third-party OAuth client cannot
// run a container-bound script (Google requires the caller and the script to
// share one Cloud project). After a push, open the sheet and test manually.
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const BASE = 'https://api.maton.ai/google-apps-script/v1';
const KEY = process.env.MATON_API_KEY || process.env.MATON_KEY;

// Canonical shipped-file set (kept in sync with dev/package.js APP_FILES).
const FILES = [
  {name: 'appsscript', type: 'JSON', src: 'appsscript.json'},
  {name: 'Code', type: 'SERVER_JS', src: 'Code.gs'},
  {name: 'ConfigService', type: 'SERVER_JS', src: 'ConfigService.gs'},
  {name: 'DataService', type: 'SERVER_JS', src: 'DataService.gs'},
  {name: 'License', type: 'SERVER_JS', src: 'License.gs'},
  {name: 'Demo', type: 'SERVER_JS', src: 'Demo.gs'},
  {name: 'js_shared', type: 'HTML', src: 'js_shared.html'},
  {name: 'styles_shared', type: 'HTML', src: 'styles_shared.html'},
  {name: 'geo_data', type: 'HTML', src: 'geo_data.html'},
  {name: 'sidebar', type: 'HTML', src: 'sidebar.html'},
  {name: 'dashboard', type: 'HTML', src: 'dashboard.html'},
  {name: 'setApiKey', type: 'HTML', src: 'setApiKey.html'}
];

function buildPayload() {
  const files = FILES.map(f => {
    const source = fs.readFileSync(path.join(ROOT, f.src), 'utf8');
    if (!source.trim()) throw new Error(f.src + ' is empty');
    return {name: f.name, type: f.type, source};
  });
  JSON.parse(files[0].source); // manifest must be valid JSON
  return {files};
}

async function call(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: {Authorization: 'Bearer ' + KEY, 'Content-Type': 'application/json'},
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch (e) { json = {raw: text.slice(0, 500)}; }
  if (!res.ok) {
    throw new Error(method + ' ' + url + ' -> HTTP ' + res.status + ': ' +
      (json.error && json.error.message ? json.error.message : text.slice(0, 300)));
  }
  return json;
}

(async () => {
  const args = process.argv.slice(2);
  const get = flag => { const i = args.indexOf(flag); return i === -1 ? null : args[i + 1]; };
  const payload = buildPayload();
  console.log('Payload: ' + payload.files.length + ' files, ' +
    Math.round(JSON.stringify(payload).length / 1024) + ' KB total');

  if (args.includes('--dry-run')) { console.log('Dry run OK.'); return; }
  if (!KEY) throw new Error('Set MATON_API_KEY (or MATON_KEY) env var');

  let scriptId = get('--script');
  if (!scriptId) {
    const parent = get('--parent');
    if (!parent) throw new Error('Pass --parent <spreadsheetId> or --script <scriptId>');
    console.log('Creating bound script project on ' + parent + ' ...');
    const proj = await call('POST', BASE + '/projects', {title: 'Databridge Dash', parentId: parent});
    scriptId = proj.scriptId;
    console.log('Created scriptId: ' + scriptId);
    console.log('Reuse it next time with: --script ' + scriptId);
  }

  console.log('Pushing content ...');
  await call('PUT', BASE + '/projects/' + scriptId + '/content', payload);

  console.log('Verifying ...');
  const back = await call('GET', BASE + '/projects/' + scriptId + '/content');
  const names = (back.files || []).map(f => f.name + ':' + f.type).sort();
  console.log('Remote files: ' + names.join(', '));
  const expected = FILES.map(f => f.name + ':' + f.type).sort();
  const ok = JSON.stringify(names) === JSON.stringify(expected);
  const sizeOk = (back.files || []).every(f => {
    const local = payload.files.find(l => l.name === f.name);
    return local && f.source === local.source;
  });
  if (!ok || !sizeOk) throw new Error('Verification FAILED: remote content differs from local');
  console.log('Verification OK - remote content matches local byte-for-byte.');
  console.log('Editor: https://script.google.com/home/projects/' + scriptId + '/edit');
})().catch(e => { console.error('ERROR: ' + e.message); process.exit(1); });
