/**
 * Rendered checks.
 *
 * Building without an error only proves the bundle parses. This actually loads
 * the built console in a headless browser, at two widths in both themes, walks
 * every screen and asserts what a reviewer would look for:
 *
 *   - the screen rendered its own content rather than the loading state;
 *   - no console error and no uncaught exception;
 *   - the page body does not scroll horizontally, so a seventeen-column table
 *     stays inside its own scroller instead of dragging the layout sideways;
 *   - an em dash appears where the fixture has nulls, on the screens that show
 *     the campaign with missing metrics;
 *   - Campaign ID never appears in the rendered DOM.
 *
 * The measurements are taken inside the page rather than inferred from a
 * screenshot: the probe loads the console in an iframe of the target width and
 * reports what the layout actually did.
 *
 * Usage: node scripts/render_check.mjs [--shots]
 */

import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, cpSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import net from 'node:net';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const WANT_SHOTS = process.argv.includes('--shots');
const SHOT_DIR = join(ROOT, 'dist-shots');

const CHROME_ROOT = '/opt/pw-browsers';
const chromeDir = readdirSync(CHROME_ROOT).find(d => /^chromium-\d+$/.test(d));
if (!chromeDir) {
  console.error('No chromium found under /opt/pw-browsers; skipping rendered checks.');
  process.exit(2);
}
const CHROME = join(CHROME_ROOT, chromeDir, 'chrome-linux', 'chrome');

/** Screens, with a string only that screen renders. */
const VIEWS = [
  { path: '/overview',       marker: 'Budget pacing by campaign group' },
  { path: '/targets',        marker: 'Plan by campaign group' },
  { path: '/monitor',        marker: 'Daily Monitor' },
  { path: '/actuals/tiktok', marker: 'TIKTOK delivery' },
  { path: '/actuals/meta',   marker: 'META delivery' },
  { path: '/actuals/google', marker: 'GOOGLE delivery' },
  { path: '/breakdowns',     marker: 'breakdown' },
  { path: '/insights',       marker: 'Operating checklist' }
];
const THEMES = ['dark', 'light'];
const WIDTHS = [1400, 900];

const PROBE = `<!doctype html>
<html><head><meta charset="utf-8"><title>probe</title>
<style>html,body{margin:0}iframe{border:0}</style></head>
<body><pre id="out">pending</pre>
<script>
const q = new URLSearchParams(location.search);
const view = q.get('view') || '/overview';
const theme = q.get('theme') || 'dark';
const w = Number(q.get('w') || 1400);
localStorage.setItem('sf-console-theme', theme);

const f = document.createElement('iframe');
f.width = w; f.height = 2000;
f.src = 'index.html#' + view;
document.body.appendChild(f);

function settled(d) {
  const c = d.querySelector('.content');
  return c && !c.querySelector('.loading') && c.textContent.trim().length > 200;
}

let tries = 0;
const timer = setInterval(() => {
  tries++;
  let d;
  try { d = f.contentDocument; } catch (e) { return; }
  if (!d || !d.body) return;
  if (!settled(d) && tries < 60) return;
  clearInterval(timer);
  const text = d.body.innerText || '';
  document.getElementById('out').textContent = JSON.stringify({
    settled: settled(d),
    bodyScrollWidth: d.body.scrollWidth,
    docScrollWidth: d.documentElement.scrollWidth,
    innerWidth: f.contentWindow.innerWidth,
    theme: d.documentElement.dataset.theme,
    emDashes: (text.match(/\\u2014/g) || []).length,
    hasCampaignId: /Campaign ID|campaign_id/.test(d.body.innerHTML),
    textLength: text.length,
    text: text.slice(0, 240000)
  });
}, 100);
</script></body></html>`;

function freePort() {
  return new Promise(res => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); });
  });
}

const dir = mkdtempSync(join(tmpdir(), 'sf-render-'));
cpSync(join(ROOT, 'dist'), dir, { recursive: true });
writeFileSync(join(dir, '__probe.html'), PROBE);

const port = await freePort();
const server = spawn('python3', ['-m', 'http.server', String(port), '--bind', '127.0.0.1'],
  { cwd: dir, stdio: 'ignore' });
await new Promise(r => setTimeout(r, 700));

const failures = [];
const notes = [];

function run(url, extra = []) {
  let stderr = '';
  let dom = '';
  try {
    dom = execFileSync(CHROME, [
      '--headless', '--no-sandbox', '--disable-gpu', '--hide-scrollbars',
      '--virtual-time-budget=9000', '--enable-logging=stderr', '--v=1',
      ...extra, '--dump-dom', url
    ], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (err) {
    stderr = String(err.stderr || '');
    dom = String(err.stdout || '');
    failures.push(`chromium exited non-zero for ${url}`);
  }
  return { dom, stderr };
}

/** Console noise chromium emits about the sandbox and GPU, not about the app. */
const BENIGN = /GPU|gpu|Vulkan|EGL|gbm|dbus|Fontconfig|DevTools|sandbox|Failed to connect|libva/;

function consoleErrors(stderr) {
  return String(stderr).split('\n')
    .filter(l => /CONSOLE|Uncaught/.test(l))
    .filter(l => !BENIGN.test(l));
}

if (WANT_SHOTS) mkdirSync(SHOT_DIR, { recursive: true });

for (const theme of THEMES) {
  for (const width of WIDTHS) {
    for (const v of VIEWS) {
      const url = `http://127.0.0.1:${port}/__probe.html?view=${encodeURIComponent(v.path)}&theme=${theme}&w=${width}`;
      const { dom, stderr } = run(url, [`--window-size=${width + 40},2400`]);

      const m = dom.match(/<pre id="out">([\s\S]*?)<\/pre>/);
      const label = `${theme} ${width}px ${v.path}`;
      if (!m || m[1].trim() === 'pending') {
        failures.push(`${label}: probe never reported (the view did not settle)`);
        continue;
      }
      let r;
      try {
        r = JSON.parse(m[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&')
                            .replace(/&lt;/g, '<').replace(/&gt;/g, '>'));
      } catch (e) {
        failures.push(`${label}: probe output was not JSON (${e.message})`);
        continue;
      }

      if (!r.settled) failures.push(`${label}: still showed the loading state`);
      if (!r.text.includes(v.marker)) failures.push(`${label}: marker "${v.marker}" missing`);
      if (r.theme !== theme) failures.push(`${label}: theme is ${r.theme}`);
      if (r.hasCampaignId) failures.push(`${label}: Campaign ID appeared in the DOM`);
      if (r.bodyScrollWidth > r.innerWidth + 1) {
        failures.push(`${label}: body scrolls horizontally (${r.bodyScrollWidth} > ${r.innerWidth})`);
      }
      const errs = consoleErrors(stderr);
      if (errs.length) failures.push(`${label}: console output — ${errs[0].trim()}`);

      notes.push(`${label.padEnd(34)} settled  ${String(r.emDashes).padStart(4)} em dashes  ` +
                 `body ${r.bodyScrollWidth}px in ${r.innerWidth}px`);
    }
  }
}

/* The fixture carries a campaign that reported nothing. The screens that show
   delivered metrics must render it as an em dash rather than as zero.
   KPI Targets is deliberately not checked: it shows only plan fields, which are
   all populated, so an em dash there would mean something else was wrong. */
const dashCheck = notes.filter(n => n.includes('/monitor') || n.includes('/overview'));
if (dashCheck.some(n => / 0 em dashes/.test(n))) {
  failures.push('A screen showing delivered metrics rendered no em dash; a null may have become a zero.');
}

if (WANT_SHOTS) {
  // The theme lives in localStorage, so it is seeded in a persistent profile
  // first and the screenshot run reuses that profile. A fresh profile per shot
  // would always come back dark.
  writeFileSync(join(dir, '__seed.html'),
    `<!doctype html><title>seed</title><script>
     localStorage.setItem('sf-console-theme', new URLSearchParams(location.search).get('theme'));
     document.title = 'seeded';
     </script>`);

  for (const theme of THEMES) {
    const profile = join(dir, `profile-${theme}`);
    execFileSync(CHROME, [
      '--headless', '--no-sandbox', '--disable-gpu', `--user-data-dir=${profile}`,
      '--virtual-time-budget=3000', '--dump-dom',
      `http://127.0.0.1:${port}/__seed.html?theme=${theme}`
    ], { stdio: ['ignore', 'ignore', 'ignore'] });

    for (const v of VIEWS) {
      const name = `${theme}-${v.path.replace(/^\//, '').replace(/\//g, '-')}.png`;
      execFileSync(CHROME, [
        '--headless', '--no-sandbox', '--disable-gpu', '--hide-scrollbars',
        `--user-data-dir=${profile}`,
        '--virtual-time-budget=9000', '--window-size=1440,3200',
        `--screenshot=${join(SHOT_DIR, name)}`,
        `http://127.0.0.1:${port}/index.html#${v.path}`
      ], { stdio: 'ignore' });
    }
  }
  console.log(`Screenshots written to ${SHOT_DIR}`);
}

server.kill();

console.log(notes.join('\n'));
console.log('');
if (failures.length) {
  console.error(`FAIL rendered checks — ${failures.length} problem(s):`);
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}
console.log(`PASS rendered checks — ${VIEWS.length} screens × ${THEMES.length} themes × ${WIDTHS.length} widths, no console errors, no horizontal body scroll`);
