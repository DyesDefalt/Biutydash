/**
 * Product-rule gate.
 *
 * CLAUDE.md and README.md state rules that are easy to honour today and easy to
 * break in six months, when someone adds a column or a tooltip. Each one gets a
 * check here so breaking it fails a command rather than reaching a screen.
 *
 * Checked against src/** and dist/**: the built bundle is what a member area
 * actually serves, and a rule that only holds in source is not a rule.
 *
 * Usage: node scripts/check_rules.mjs
 */

import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const failures = [];
const passes = [];

function walk(dir, exts) {
  if (!existsSync(dir)) return [];
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p, exts));
    else if (!exts || exts.includes(extname(p))) out.push(p);
  }
  return out;
}

const rel = p => p.slice(ROOT.length + 1);

/* ---------- 1. Campaign ID must never reach the UI ---------- */
{
  const files = [
    ...walk(join(ROOT, 'src'), ['.js', '.jsx', '.css']),
    ...walk(join(ROOT, 'dist'), ['.js', '.css', '.html', '.json']),
    join(ROOT, 'index.html')
  ];
  // The identifier names legitimately appear in exactly one place: the guard in
  // schema.js that rejects them, which the bundler then inlines into dist. Each
  // occurrence is matched against that guard in context, so a real leak — a
  // column, a tooltip, a URL — cannot hide behind a blanket file exemption.
  const GUARD = [
    /FORBIDDEN_FIELDS/,
    /\[\s*['"`]campaign_id['"`]\s*,\s*['"`]campaignId['"`]\s*,\s*['"`]id['"`]\s*\]/,
    /carries \$\{[^}]*\}\. Campaign ID must never enter the UI layer/,
    /Campaign ID must never enter the UI layer/,
    /Campaign ID must never reach the UI|Campaign Name is the identity/
  ];
  const hits = [];
  for (const f of files) {
    const s = readFileSync(f, 'utf8');
    for (const needle of ['Campaign ID', 'campaign_id', 'campaignId']) {
      let i = s.indexOf(needle);
      while (i !== -1) {
        const ctx = s.slice(Math.max(0, i - 90), i + needle.length + 90);
        if (!GUARD.some(re => re.test(ctx))) {
          hits.push(`${rel(f)} carries "${needle}" outside the guard: …${ctx.replace(/\s+/g, ' ').slice(60, 150)}…`);
        }
        i = s.indexOf(needle, i + needle.length);
      }
    }
  }
  if (hits.length) failures.push(...hits);
  else passes.push('Campaign ID and campaign_id appear nowhere but the guard that rejects them, in src and in dist');
}

/* ---------- 2. The demo label is present and the flag is set ---------- */
{
  const data = JSON.parse(readFileSync(join(ROOT, 'public', 'data', 'demo-dashboard.json'), 'utf8'));
  if (data.is_demo_data !== true) failures.push('public fixture does not set is_demo_data: true');
  else passes.push('fixture declares is_demo_data: true');

  const built = walk(join(ROOT, 'dist'), ['.js']).map(f => readFileSync(f, 'utf8')).join('\n');
  const src = walk(join(ROOT, 'src'), ['.jsx']).map(f => readFileSync(f, 'utf8')).join('\n');
  for (const [where, s] of [['src', src], ['dist', built]]) {
    if (!s.includes('DEMO WORKSPACE')) failures.push(`${where} does not carry the DEMO WORKSPACE label`);
    if (!s.includes('Demo data only')) failures.push(`${where} does not carry the "Demo data only" marker`);
  }
  passes.push('the demo workspace label ships in both src and dist');
}

/* ---------- 3. No credentials, no live platform calls, no write paths ---------- */
{
  const files = walk(join(ROOT, 'src'), ['.js', '.jsx']);
  const banned = [
    [/api[_-]?key\s*[:=]\s*['"][^'"]{8,}/i, 'a literal API key'],
    [/graph\.facebook\.com|business-api\.tiktok\.com|googleads\.googleapis\.com/, 'a live ad-platform endpoint'],
    [/Bearer\s+[A-Za-z0-9._-]{20,}/, 'a bearer token']
  ];
  for (const f of files) {
    const s = readFileSync(f, 'utf8');
    for (const [re, what] of banned) {
      if (re.test(s)) failures.push(`${rel(f)} contains ${what}`);
    }
  }
  // The only fetch in the app must be the local fixture.
  const fetches = [];
  for (const f of files) {
    for (const m of readFileSync(f, 'utf8').matchAll(/fetch\(([^)]*)\)/g)) {
      fetches.push(`${rel(f)}: fetch(${m[1].trim()})`);
    }
  }
  const external = fetches.filter(x => !/DATA_URL/.test(x));
  if (external.length) failures.push(`network calls beyond the local fixture: ${external.join('; ')}`);
  else passes.push(`the only network call is the local fixture (${fetches.length} fetch site)`);
}

/* ---------- 4. Missing data renders as unavailable, not as zero ---------- */
/* Asserted by running the code rather than by grepping for `?? 0`: the rule is
   about what a reader sees, and the only honest way to check that is to put a
   null through the formatter, the aggregator and the engine. */
{
  const { fmtValue, aggregate, EM_DASH } = await import('../src/lib/metrics.js');
  const { deriveRow } = await import('../src/lib/derive.js');
  const { analyse } = await import('../src/lib/engine.js');

  for (const fmt of ['currency', 'currencyCompact', 'percent', 'ratio', 'number']) {
    if (fmtValue(null, fmt) !== EM_DASH) failures.push(`fmtValue(null, '${fmt}') is not an em dash`);
    if (fmtValue(undefined, fmt) !== EM_DASH) failures.push(`fmtValue(undefined, '${fmt}') is not an em dash`);
    if (fmtValue(NaN, fmt) !== EM_DASH) failures.push(`fmtValue(NaN, '${fmt}') is not an em dash`);
  }
  if (aggregate([{ spend: null }, { spend: null }], 'spend') !== null) {
    failures.push('aggregate over all-null values returned a number instead of null');
  }
  if (aggregate([{ clicks: 5, impressions: 0 }], 'ctr') !== null) {
    failures.push('a ratio with a zero denominator returned a number instead of null');
  }

  const blank = {
    campaign_name: 'Nothing reported', platform: 'META', channel: 'META',
    campaign_group: 'G', metric_type: 'Clicks',
    start_date: '2026-08-01', end_date: '2026-08-31',
    planned_budget: 100, planned_kpi: 10, cpr_target: 10, expected_daily_spend: 3,
    yesterday_spend: null, yesterday_result: null,
    actual_spend_to_date: null, actual_result_to_date: null, daily: []
  };
  const d = deriveRow(blank, '2026-08-09');
  for (const k of ['absorbedPct', 'spendGap', 'spendGapPct', 'actualCpr']) {
    if (d[k] !== null) failures.push(`deriveRow turned an unreported ${k} into ${d[k]}`);
  }
  const { findings } = analyse([blank], '2026-08-09');
  if (findings.length) {
    failures.push(`a campaign that reported nothing produced ${findings.length} finding(s)`);
  }
  passes.push('nulls survive formatting, aggregation and analysis as unavailable rather than as zero');
}

/* ---------- 5. The pacing thresholds are stated once ---------- */
{
  const schema = readFileSync(join(ROOT, 'src', 'lib', 'schema.js'), 'utf8');
  if (!/WARN_PCT:\s*10/.test(schema) || !/CRITICAL_PCT:\s*20/.test(schema)) {
    failures.push('schema.js no longer declares the 10% / 20% pacing thresholds from README.md');
  } else {
    passes.push('pacing thresholds are 10% warning and 20% critical, declared once in schema.js');
  }
}

/* ---------- report ---------- */
for (const p of passes) console.log(`PASS ${p}`);
if (failures.length) {
  console.error('');
  for (const f of failures) console.error(`FAIL ${f}`);
  process.exit(1);
}
console.log('\nPASS all product rules');
