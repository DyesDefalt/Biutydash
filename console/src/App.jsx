/**
 * The application shell: navigation, global filters, and the view router.
 *
 * Filter state lives in the URL rather than in component state, so a view with
 * a particular slice of the portfolio can be pasted into a chat and opened by
 * someone else showing the same thing. Only non-default values are written, so
 * the common case stays a clean `#/overview`.
 *
 * Routing is hash-based on purpose. This console is meant to be dropped into a
 * member area or a static host with no server rewrite rules; a history-API
 * router would 404 on refresh in exactly that setting.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { validatePayload, availableDimensions, freshnessOf } from './lib/schema.js';
import { analyse, summarise, checklist, highlights, unsettledWindow } from './lib/engine.js';
import { isAIEnabled } from './lib/ai-adapter.js';
import {
  deriveAll, applyFilters, optionsFor, FILTER_DEFAULTS,
  PACING_OPTIONS, RANGES
} from './lib/derive.js';
import { fmtDate } from './lib/metrics.js';

import Overview from './views/Overview.jsx';
import Targets from './views/Targets.jsx';
import DailyMonitor from './views/DailyMonitor.jsx';
import Actuals from './views/Actuals.jsx';
import Breakdowns from './views/Breakdowns.jsx';
import Insights from './views/Insights.jsx';

/** The seven screens README.md requires, plus Breakdowns for the v2 dimensions. */
const VIEWS = [
  { path: '/overview',        num: '01', label: 'Overview',          title: 'Overview',            sub: 'Campaign pacing and KPI performance across the portfolio' },
  { path: '/targets',         num: '02', label: 'KPI Targets',       title: 'KPI Targets',         sub: 'The plan each campaign is being measured against' },
  { path: '/monitor',         num: '03', label: 'Daily Monitor',     title: 'Daily Monitor',       sub: 'Yesterday against expected daily spend and KPI' },
  { path: '/actuals/tiktok',  num: '04', label: 'TikTok Actuals',    title: 'TikTok Actuals',      sub: 'Delivered metrics for the TikTok channel', channel: 'TIKTOK' },
  { path: '/actuals/meta',    num: '05', label: 'Meta Actuals',      title: 'Meta Actuals',        sub: 'Delivered metrics for the Meta channel',   channel: 'META' },
  { path: '/actuals/google',  num: '06', label: 'Google Actuals',    title: 'Google Actuals',      sub: 'Delivered metrics for the Google channel', channel: 'GOOGLE' },
  { path: '/breakdowns',      num: '07', label: 'Breakdowns',        title: 'Breakdowns',          sub: 'Audience and placement dimensions reported by the platforms' },
  { path: '/insights',        num: '08', label: 'Insights / Alerts', title: 'Insights / Alerts',   sub: 'Ranked findings and the operating checklist for today' }
];

const DATA_URL = `${import.meta.env.BASE_URL}data/demo-dashboard.json`;
const THEME_KEY = 'sf-console-theme';

function readLocation() {
  const raw = window.location.hash.replace(/^#/, '');
  const [path, qs] = raw.split('?');
  const params = Object.fromEntries(new URLSearchParams(qs || ''));
  const known = VIEWS.some(v => v.path === path);
  return {
    path: known ? path : VIEWS[0].path,
    filters: { ...FILTER_DEFAULTS, ...params }
  };
}

function writeLocation(path, filters) {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(filters)) {
    if (v !== FILTER_DEFAULTS[k]) qs.set(k, v);
  }
  const s = qs.toString();
  window.location.hash = `#${path}${s ? `?${s}` : ''}`;
}

export default function App() {
  const [loc, setLoc] = useState(readLocation);
  const [payload, setPayload] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [theme, setTheme] = useState(
    () => localStorage.getItem(THEME_KEY) || document.documentElement.dataset.theme || 'dark');

  useEffect(() => {
    const onHash = () => setLoc(readLocation());
    window.addEventListener('hashchange', onHash);
    if (!window.location.hash) writeLocation(VIEWS[0].path, FILTER_DEFAULTS);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem(THEME_KEY, theme);
  }, [theme]);

  useEffect(() => {
    let live = true;
    fetch(DATA_URL)
      .then(r => {
        if (!r.ok) throw new Error(`${r.status} ${r.statusText}`);
        return r.json();
      })
      .then(j => { if (live) setPayload(j); })
      .catch(e => { if (live) setLoadError(String(e.message || e)); });
    return () => { live = false; };
  }, []);

  const setFilter = useCallback((patch) => {
    setLoc(prev => {
      const next = { ...prev.filters, ...patch };
      writeLocation(prev.path, next);
      return { ...prev, filters: next };
    });
  }, []);

  const resetFilters = useCallback(() => {
    setLoc(prev => {
      writeLocation(prev.path, FILTER_DEFAULTS);
      return { ...prev, filters: { ...FILTER_DEFAULTS } };
    });
  }, []);

  const validation = useMemo(
    () => (payload ? validatePayload(payload) : null), [payload]);

  const asOf = payload?.period?.as_of || null;
  const currency = payload?.currency || 'Rp';
  const freshness = useMemo(() => (payload ? freshnessOf(payload) : null), [payload]);

  const all = useMemo(
    () => (validation?.ok ? deriveAll(payload.kpi_targets, asOf) : []),
    [payload, validation, asOf]);

  const view = VIEWS.find(v => v.path === loc.path) || VIEWS[0];

  // An Actuals screen is a channel view. Its channel is fixed by the route, so
  // the Channel control would silently contradict the page; it is disabled there
  // rather than removed, so the bar does not reflow between screens.
  const effectiveFilters = view.channel
    ? { ...loc.filters, channel: view.channel }
    : loc.filters;

  const rows = useMemo(
    () => applyFilters(all, effectiveFilters), [all, effectiveFilters]);

  const analysis = useMemo(
    () => (rows.length ? analyse(rows, asOf, freshness) : { findings: [], failures: [], skipped: [] }),
    [rows, asOf, freshness]);

  const unsettled = useMemo(
    () => (asOf && freshness ? unsettledWindow(asOf, freshness) : null), [asOf, freshness]);

  const shared = {
    rows, all, asOf, currency, analysis, freshness, unsettled,
    filters: effectiveFilters, setFilter,
    period: payload?.period || null
  };

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-mark">SF</span>
          <span>
            <strong>Smartfren</strong>
            <small>Performance Console</small>
          </span>
        </div>
        <nav className="nav" aria-label="Primary navigation">
          {VIEWS.map(v => (
            <a key={v.path}
               className={v.path === view.path ? 'active' : ''}
               aria-current={v.path === view.path ? 'page' : undefined}
               href={`#${v.path}`}>
              <b>{v.num}</b>{v.label}
            </a>
          ))}
        </nav>
        <div className="sidebar-foot">
          <span className="dot good" /> Demo data only
        </div>
      </aside>

      <main className="main">
        <header className="header">
          <div>
            <div className="eyebrow">SMARTFREN · DEMO WORKSPACE</div>
            <h1>{view.title}</h1>
            <p>{view.sub}</p>
          </div>
          <div className="header-actions">
            <span className="sync">
              {payload ? `Synthetic snapshot · ${fmtDate(asOf)}` : 'Loading…'}
            </span>
            <span className={`pill ${isAIEnabled() ? 'pill-good' : 'pill-unknown'}`}>
              {isAIEnabled() ? 'AI narration on' : 'AI narration off'}
            </span>
            <button type="button" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}>
              {theme === 'dark' ? 'Light' : 'Dark'}
            </button>
          </div>
        </header>

        <FilterBar
          rows={all}
          filters={loc.filters}
          lockedChannel={view.channel || null}
          period={payload?.period}
          onChange={setFilter}
          onReset={resetFilters}
        />

        <div className="content">
          {loadError ? (
            <div className="notice notice-crit">
              <strong>The demo dataset could not be loaded.</strong>
              <p>{loadError}</p>
              <p>Expected it at <code>{DATA_URL}</code>. Run <code>npm run dev</code> or serve <code>dist/</code> over HTTP; opening the file directly blocks the fetch.</p>
            </div>
          ) : !payload ? (
            <div className="loading">Loading demo data…</div>
          ) : !validation.ok ? (
            <div className="notice notice-crit">
              <strong>The dataset did not pass validation, so nothing is shown.</strong>
              <ul>{validation.errors.map((e, i) => <li key={i}>{e}</li>)}</ul>
            </div>
          ) : (
            <>
              {unsettled && (unsettled.resultDays > 0 || unsettled.spendDays > 0) ? (
                <FreshnessNotice unsettled={unsettled} asOf={asOf} />
              ) : null}

              {validation.warnings.length ? (
                <details className="notice notice-warn">
                  <summary>{validation.warnings.length} data warning{validation.warnings.length > 1 ? 's' : ''} — some features are limited</summary>
                  <ul>{validation.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>
                </details>
              ) : null}

              {view.path === '/overview'   ? <Overview {...shared} /> : null}
              {view.path === '/targets'    ? <Targets {...shared} /> : null}
              {view.path === '/monitor'    ? <DailyMonitor {...shared} /> : null}
              {view.channel                ? <Actuals {...shared} channel={view.channel} /> : null}
              {view.path === '/breakdowns' ? <Breakdowns {...shared} dimensions={availableDimensions(all)} /> : null}
              {view.path === '/insights'   ? <Insights {...shared} summary={summarise(analysis.findings)}
                                                       checklist={checklist(analysis.findings)}
                                                       highlights={highlights(rows, asOf)} /> : null}
            </>
          )}
        </div>
      </main>
    </div>
  );
}

/**
 * Stated once, at the top, rather than repeated on every card.
 *
 * The recent past is still moving: platforms restate spend and especially
 * results for a few days after the fact. The pipeline re-pulls a trailing window
 * every morning so those corrections land, but yesterday itself is genuinely
 * incomplete at read time — not wrong, just unfinished — and the only honest
 * thing to do is show it and say so.
 */
function FreshnessNotice({ unsettled, asOf }) {
  const parts = [];
  if (unsettled.resultDays > 0) {
    parts.push(`results for the last ${unsettled.resultDays} day${unsettled.resultDays > 1 ? 's' : ''}`);
  }
  if (unsettled.spendDays > 0) {
    parts.push(`spend for the last ${unsettled.spendDays} day${unsettled.spendDays > 1 ? 's' : ''}`);
  }
  return (
    <div className="notice notice-info">
      <strong>Some figures are still settling.</strong>
      <p>
        Ad platforms revise the recent past, so {parts.join(' and ')} may still rise.
        Data runs to {fmtDate(asOf)} and the pipeline re-pulls the last{' '}
        {unsettled.refreshWindowDays} days each morning, so anything older than that is settled.
        Provisional figures are marked wherever they are shown; nothing is hidden.
      </p>
    </div>
  );
}

/**
 * The seven global controls README.md requires. Labels are the uppercase
 * mono captions from the reference console, kept as literal text so the
 * validation script can assert on them.
 */
function FilterBar({ rows, filters, lockedChannel, period, onChange, onReset }) {
  const platforms = optionsFor(rows, 'platform');
  const channels = optionsFor(rows, 'channel');
  const groups = optionsFor(rows, 'campaign_group');
  const goals = optionsFor(rows, 'metric_type');
  const flight = period ? `${fmtDate(period.start)} – ${fmtDate(period.end)}` : 'Flight to date';

  return (
    <section className="filter-bar" aria-label="Global grouping filters">
      <label>DATE RANGE
        <select value={filters.range} onChange={e => onChange({ range: e.target.value })}>
          {RANGES.map(r => (
            <option key={r.key} value={r.key}>
              {r.key === 'flight' ? `${r.label} · ${flight}` : r.label}
            </option>
          ))}
        </select>
      </label>

      <label>PLATFORM
        <select value={filters.platform} onChange={e => onChange({ platform: e.target.value })}>
          <option value="all">All platforms</option>
          {platforms.map(p => <option key={p} value={p}>{p}</option>)}
        </select>
      </label>

      <label>CHANNEL
        <select value={lockedChannel || filters.channel}
                disabled={Boolean(lockedChannel)}
                title={lockedChannel ? 'This screen is fixed to one channel' : undefined}
                onChange={e => onChange({ channel: e.target.value })}>
          <option value="all">All channels</option>
          {channels.map(c => <option key={c} value={c}>{c}</option>)}
        </select>
      </label>

      <label>CAMPAIGN GROUP
        <select value={filters.group} onChange={e => onChange({ group: e.target.value })}>
          <option value="all">All groups</option>
          {groups.map(g => <option key={g} value={g}>{g}</option>)}
        </select>
      </label>

      <label>METRICS GOAL
        <select value={filters.goal} onChange={e => onChange({ goal: e.target.value })}>
          <option value="all">All metrics</option>
          {goals.map(g => <option key={g} value={g}>{g}</option>)}
        </select>
      </label>

      <label>PACING STATUS
        <select value={filters.pacing} onChange={e => onChange({ pacing: e.target.value })}>
          {PACING_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      </label>

      <button type="button" onClick={onReset}>Reset filters</button>
    </section>
  );
}
