"""Fixture, token and control validator.

This is the starter's `scripts/validate_demo.py` rewritten for the Vite layout,
keeping every guarantee it had:

  * the fixture loads, is labelled demo data, and has the expected row count;
  * the required global control labels are present;
  * the design tokens are the Databridge ones, not something re-derived by eye;
  * Campaign ID and campaign_id are absent from the shipped application files.

What changed, and why: the starter checked one hand-written `src/index.html`
against `scripts/dashboard.js`. This project builds with Vite, so the same
guarantees are checked against the React sources **and** against the built
`dist/`, since the built bundle is what a member area actually serves. The row
count moved from 30 to 35 because the fixture grew the edge cases the console
has to survive; the number is asserted, not merely printed, so it cannot drift
unnoticed.

Usage: python3 scripts/validate_demo.py
"""

import json
import re
import sys
from pathlib import Path

root = Path(__file__).resolve().parents[1]

src = root / 'src'
dist = root / 'dist'
index_html = root / 'index.html'
tokens = src / 'styles' / 'tokens.css'
app_css = src / 'styles' / 'app.css'
data_path = root / 'public' / 'data' / 'demo-dashboard.json'

EXPECTED_ROWS = 35

failures: list[str] = []
notes: list[str] = []


def require(condition: bool, message: str) -> None:
    if not condition:
        failures.append(message)


def read(p: Path) -> str:
    return p.read_text(encoding='utf-8')


def read_all(paths) -> str:
    return '\n'.join(read(p) for p in paths)


# ---------------------------------------------------------------- files exist
for p in (index_html, tokens, app_css, data_path):
    require(p.exists(), f'missing required file: {p.relative_to(root)}')

if failures:
    for f in failures:
        print(f'FAIL {f}')
    sys.exit(1)

require(dist.exists(),
        'dist/ is missing — run `npm run build`; the built console is committed '
        'so it can be served without a toolchain')

jsx_sources = sorted(src.rglob('*.jsx'))
js_sources = sorted(src.rglob('*.js'))
dist_js = sorted(dist.rglob('*.js')) if dist.exists() else []
dist_css = sorted(dist.rglob('*.css')) if dist.exists() else []

source_text = read_all(jsx_sources + js_sources) + read(index_html)
dist_text = read_all(dist_js) if dist_js else ''
dist_css_text = read_all(dist_css) if dist_css else ''

# --------------------------------------------------------------- the fixture
data = json.loads(read(data_path))

require(data.get('is_demo_data') is True,
        'fixture does not declare is_demo_data: true')
require(data.get('schema_version') == 2,
        f'fixture schema_version is {data.get("schema_version")}, expected 2')
require(len(data.get('kpi_targets', [])) == EXPECTED_ROWS,
        f'fixture has {len(data.get("kpi_targets", []))} rows, expected {EXPECTED_ROWS}')

required_fields = [
    'campaign_name', 'platform', 'channel', 'campaign_group', 'metric_type',
    'start_date', 'end_date', 'planned_budget', 'planned_kpi', 'cpr_target',
    'expected_daily_spend', 'yesterday_spend', 'yesterday_result',
    'actual_result_to_date', 'actual_spend_to_date',
]
for i, row in enumerate(data.get('kpi_targets', [])):
    missing = [f for f in required_fields if f not in row]
    require(not missing, f'kpi_targets[{i}] is missing {missing}')
    forbidden = [f for f in ('campaign_id', 'campaignId', 'id') if f in row]
    require(not forbidden, f'kpi_targets[{i}] carries {forbidden}; Campaign Name is the identity')

# v1 compatibility: every v1 field kept its name and meaning, so a mapping
# written against v1 still loads. v2 adds only optional keys.
v2_only = {'daily', 'breakdowns', 'currency'}
extra = set()
for row in data.get('kpi_targets', []):
    extra |= set(row) - set(required_fields)
require(extra <= v2_only,
        f'fixture rows carry undeclared fields: {sorted(extra - v2_only)}')

# The edge cases the console has to survive must actually be in the fixture,
# or the screens that handle them are never exercised.
rows = data.get('kpi_targets', [])
require(any(r.get('actual_spend_to_date') is None for r in rows),
        'no campaign reports null metrics; the em-dash path is untested')
require(any(r.get('start_date', '') > data['period']['as_of'] for r in rows),
        'no campaign starts after the as-of date; the not-started path is untested')
require(any(r.get('end_date', '') < data['period']['as_of'] for r in rows),
        'no campaign ends before the as-of date; the finished path is untested')
require(any(r.get('daily') for r in rows),
        'no campaign carries a daily series; trend and anomaly detection are untested')
require(any(r.get('breakdowns') for r in rows),
        'no campaign carries breakdowns; the Breakdowns screen is untested')

# Data freshness. Ad platforms restate the recent past; without this block the
# console cannot tell a settled figure from one that is still arriving.
freshness = data.get('data_freshness')
require(isinstance(freshness, dict), 'the payload declares no data_freshness block')
if isinstance(freshness, dict):
    settle = freshness.get('settle_days') or {}
    require('spend' in settle and 'result' in settle,
            'data_freshness.settle_days must cover spend and result')
    window = freshness.get('refresh_window_days')
    require(isinstance(window, int) and window >= max(settle.values() or [0]),
            'data_freshness.refresh_window_days must cover the longest settle window, '
            'or a restated figure is never corrected')
    require(bool(freshness.get('last_refresh')),
            'data_freshness.last_refresh is missing; settling time is measured from the pull')

# The derived analysis an agent reads instead of scraping the UI.
analysis_path = root / 'public' / 'data' / 'analysis.json'
require(analysis_path.exists(),
        'public/data/analysis.json is missing — run `npm run export:analysis`')
if analysis_path.exists():
    analysis = json.loads(read(analysis_path))
    require(analysis.get('is_demo_data') is True, 'analysis.json is not labelled demo data')
    require(bool(analysis.get('findings')), 'analysis.json carries no findings')
    require('campaign_id' not in read(analysis_path),
            'analysis.json carries campaign_id; Campaign Name is the identity')
    require(analysis.get('seasonality', {}).get('usable') is not None,
            'analysis.json does not report whether a weekday profile was fitted')

daily_points = sum(len(r.get('daily') or []) for r in rows)
notes.append(f'{len(rows)} campaign rows, {daily_points} daily points, '
             f'{len({d for r in rows for d in (r.get("breakdowns") or {})})} breakdown dimensions')

# --------------------------------------------------- required global controls
# README.md names seven. They are checked as the literal uppercase captions the
# UI renders, in the sources and in the built bundle.
controls = ['DATE RANGE', 'PLATFORM', 'CHANNEL', 'CAMPAIGN GROUP',
            'METRICS GOAL', 'PACING STATUS', 'Reset filters']
for token in controls:
    require(token in source_text, f'global control "{token}" is missing from src/')
    require(not dist_text or token in dist_text, f'global control "{token}" is missing from dist/')

# The seven screens README.md requires.
screens = ['Overview', 'KPI Targets', 'Daily Monitor', 'TikTok Actuals',
           'Meta Actuals', 'Google Actuals', 'Insights / Alerts']
for token in screens:
    require(token in source_text, f'required screen "{token}" is missing from src/')
    require(not dist_text or token in dist_text, f'required screen "{token}" is missing from dist/')

require('DEMO WORKSPACE' in source_text, 'the DEMO WORKSPACE label is missing from src/')
require(not dist_text or 'DEMO WORKSPACE' in dist_text,
        'the DEMO WORKSPACE label is missing from dist/')

# --------------------------------------------------------------- the tokens
tokens_text = read(tokens)
# Written with spaces after the colon here; the starter's file had none, so the
# comparison is made on the whitespace-stripped text rather than by reformatting
# the stylesheet to suit the test.
tokens_flat = ''.join(tokens_text.split())
dark = {
    '--bg': '#07111F', '--side': '#050D18', '--surf': '#0E1B30', '--elev': '#12223A',
    '--bd': '#1B2C47', '--bd2': '#25395C', '--tx': '#E9EFF8', '--tx2': '#94A6C0',
    '--tx3': '#5E7391', '--mint': '#00D9A3', '--pos': '#34D399', '--warn': '#F5B546',
    '--crit': '#FF6B6B', '--info': '#5B9DF9',
}
light = {
    '--bg': '#F6F5F1', '--side': '#EFEDE7', '--surf': '#FFFEFB', '--elev': '#F7F5F0',
    '--bd': '#E2DED3', '--bd2': '#D2CDBE', '--tx': '#111820', '--tx2': '#5B6573',
    '--tx3': '#8B95A3', '--mint': '#00A47B', '--pos': '#0F9D6B', '--warn': '#B0770B',
    '--crit': '#CE423C', '--info': '#2A6BCC',
}
for name, value in {**dark, **light}.items():
    require(f'{name}:{value}' in tokens_flat,
            f'design token {name}:{value} is not present in tokens.css')

require('Geist' in tokens_text and 'Geist Mono' in tokens_text,
        'Geist and Geist Mono are not declared in tokens.css')
def strip_comments(text: str) -> str:
    """Comments explain why the CDN is not used; only real references count."""
    text = re.sub(r'/\*.*?\*/', '', text, flags=re.S)
    return re.sub(r'<!--.*?-->', '', text, flags=re.S)


for label, text in (('tokens.css', tokens_text), ('index.html', read(index_html))):
    require('fonts.googleapis.com' not in strip_comments(text),
            f'{label} still links the Google Fonts CDN; the faces are self-hosted so '
            'an offline or CSP-restricted member area does not silently fall back')
for face in ('Geist-Variable.woff2', 'GeistMono-Variable.woff2'):
    require((root / 'public' / 'fonts' / face).exists(), f'self-hosted font {face} is missing')

app_css_text = read(app_css)
for token in ('.kpis', '.table-wrap'):
    require(token in app_css_text, f'{token} is missing from app.css')
# The minifier is free to lowercase a hex value; what matters is that the value
# is the Databridge one.
require(not dist_css_text or ('--mint' in dist_css_text and '#00d9a3' in dist_css_text.lower()),
        'the Databridge tokens did not survive the build into dist/')

# ------------------------------------------------------- Campaign ID absence
# The identifier legitimately appears in the guard that rejects it. Everything
# else is a leak.
for path in jsx_sources + js_sources:
    text = read(path)
    if path.name == 'schema.js':
        continue
    for needle in ('Campaign ID', 'campaign_id', 'campaignId'):
        require(needle not in text,
                f'{path.relative_to(root)} carries "{needle}"; Campaign Name is the identity')
require('campaign_id' not in json.dumps(data),
        'the fixture carries campaign_id')

# ------------------------------------------------------------------- report
if failures:
    for f in failures:
        print(f'FAIL {f}')
    print(f'\n{len(failures)} check(s) failed')
    sys.exit(1)

print(f'PASS demo fixture: {len(rows)} rows, schema v2, is_demo_data true')
print(f'PASS fixture edge cases present: {notes[0]}')
print(f'PASS required global controls: {", ".join(controls)}')
print(f'PASS required screens: {", ".join(screens)}')
print('PASS Databridge tokens exact in both themes, Geist self-hosted, no font CDN')
print('PASS Campaign ID fields absent from application files, fixture and analysis export')
print(f'PASS data freshness declared: settle {freshness["settle_days"]}, '
      f'refresh window {freshness["refresh_window_days"]} days')
print('PASS checked against src/ and the built dist/')
