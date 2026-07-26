// Dev-only ship gate: scans shipped files for AI-writing tells and design
// slop markers before release. Usage: node dev/qa_scan.js
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SHIPPED = ['Code.gs', 'ConfigService.gs', 'DataService.gs', 'License.gs', 'Demo.gs',
  'js_shared.html', 'styles_shared.html', 'sidebar.html', 'dashboard.html', 'setApiKey.html', 'README.md'];
// geo_data.html is generated GeoJSON (place names + numbers); exclude from the
// prose ship-gate to avoid false positives on foreign place names.
const SKIP_EXT = {'.xlsx': 1, '.png': 1, '.jpg': 1, '.jpeg': 1, '.gif': 1, '.pdf': 1, '.zip': 1};
const PRODUCT_DIR = path.join(ROOT, 'product');
if (fs.existsSync(PRODUCT_DIR)) {
  for (const f of fs.readdirSync(PRODUCT_DIR)) {
    if (SKIP_EXT[path.extname(f).toLowerCase()]) continue; // binary assets are not text-scanned
    SHIPPED.push(path.join('product', f));
  }
}

// Convergent bans from taste-skill / hallmark / humanizer / ultimate-humanizer.
const CHECKS = [
  {name: 'em dash', re: /—/g},
  {name: 'en dash', re: /–/g},
  {name: 'AI vocabulary', re: /\b(delve|seamless(ly)?|leverag(e|ing)|elevate your|unleash|game.?changer|revolutioniz|effortless(ly)?|empower(ing)?|supercharge)\b/gi},
  {name: 'signposting filler', re: /\b(let's dive in|here's what you need to know|in today's (fast-paced|digital) world|look no further)\b/gi},
  {name: 'italic header tell', re: /<(h[1-6])[^>]*>\s*<(i|em)\b/gi},
  {name: 'pictographic emoji', re: /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/gu}
];

let failures = 0;
for (const file of SHIPPED) {
  const full = path.join(ROOT, file);
  if (!fs.existsSync(full)) continue;
  const text = fs.readFileSync(full, 'utf8');
  for (const check of CHECKS) {
    const matches = text.match(check.re);
    if (matches) {
      failures++;
      const lines = [];
      text.split('\n').forEach((line, i) => {
        check.re.lastIndex = 0;
        if (check.re.test(line)) lines.push(i + 1);
      });
      console.error('FAIL ' + file + ': ' + check.name + ' x' + matches.length +
        ' (lines ' + lines.slice(0, 8).join(', ') + (lines.length > 8 ? ', ...' : '') + ')');
    }
  }
}

if (failures) {
  console.error('\n' + failures + ' slop check(s) failed.');
  process.exit(1);
}
console.log('QA scan clean: no em/en dashes, AI vocabulary, filler, italic headers, or emoji in shipped files.');
