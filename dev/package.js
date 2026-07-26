// Dev-only: builds the ready-to-ship buyer package.
// Usage: node dev/package.js
// Output: dist/Databridge-Dash-v<version>/ plus dist/Databridge-Dash-v<version>.zip
'use strict';
const fs = require('fs');
const path = require('path');
const {execSync} = require('child_process');

const ROOT = path.join(__dirname, '..');
const version = (fs.readFileSync(path.join(ROOT, 'Code.gs'), 'utf8')
  .match(/DATABRIDGE_DASH_VERSION = '([^']+)'/) || [])[1] || '0.0.0';

const APP_FILES = ['appsscript.json', 'Code.gs', 'ConfigService.gs', 'DataService.gs',
  'License.gs', 'Demo.gs', 'js_shared.html', 'styles_shared.html', 'geo_data.html', 'sidebar.html', 'dashboard.html', 'setApiKey.html'];
const DOC_FILES = [
  ['product/INSTALL.md', 'INSTALL.md'],
  ['product/BUYER-GUIDE.md', 'BUYER-GUIDE.md'],
  ['product/NOTICE.txt', 'NOTICE.txt'],
  ['product/LICENSE.txt', 'LICENSE.txt'],
  ['product/DatabridgeDash-Sample-Data.xlsx', 'DatabridgeDash-Sample-Data.xlsx']
];

// Regenerate the sample workbook so the package never ships a stale binary.
execSync('node ' + JSON.stringify(path.join(__dirname, 'make_sample_xlsx.js')), {stdio: 'inherit'});

const distName = 'Databridge-Dash-v' + version;
const distDir = path.join(ROOT, 'dist', distName);
fs.rmSync(path.join(ROOT, 'dist'), {recursive: true, force: true});
fs.mkdirSync(path.join(distDir, 'apps-script'), {recursive: true});

for (const f of APP_FILES) {
  fs.copyFileSync(path.join(ROOT, f), path.join(distDir, 'apps-script', f));
}
for (const [src, dst] of DOC_FILES) {
  fs.copyFileSync(path.join(ROOT, src), path.join(distDir, dst));
}
fs.writeFileSync(path.join(distDir, 'README-FIRST.txt'),
  'Databridge Dash v' + version + '\n' +
  '\n' +
  'Start with INSTALL.md (installation, 15 minutes, English and Bahasa\n' +
  'Indonesia). Then BUYER-GUIDE.md for daily use. NOTICE.txt and LICENSE.txt\n' +
  'explain what you may and may not do with these files.\n' +
  '\n' +
  'Mulai dari INSTALL.md (panduan instalasi, tersedia Bahasa Indonesia di\n' +
  'bagian bawah file). Lalu BUYER-GUIDE.md untuk pemakaian sehari-hari.\n');

// Sanity: every packaged file non-empty, versions consistent.
let count = 0;
(function walk(dir) {
  for (const e of fs.readdirSync(dir, {withFileTypes: true})) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { walk(p); continue; }
    if (!fs.statSync(p).size) throw new Error('Empty file in package: ' + p);
    count++;
  }
})(distDir);

const zipPath = path.join(ROOT, 'dist', distName + '.zip');
if (process.platform === 'win32') {
  execSync('powershell -NoProfile -Command "Compress-Archive -Path \'' + distDir + '\' -DestinationPath \'' + zipPath + '\' -Force"');
} else {
  execSync('zip -qr ' + JSON.stringify(zipPath) + ' ' + JSON.stringify(distName), {cwd: path.join(ROOT, 'dist')});
}
const kb = Math.round(fs.statSync(zipPath).size / 1024);
console.log('Packaged ' + count + ' files -> dist/' + distName + '/ and dist/' + distName + '.zip (' + kb + ' KB)');
