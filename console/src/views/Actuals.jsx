/**
 * Actuals — delivered metrics for one channel.
 *
 * TikTok, Meta and Google are three routes into this one component rather than
 * three near-identical files: the platforms differ in what they report, not in
 * how it should be read, and three copies would drift the moment one of them
 * gained a metric.
 *
 * Which columns appear is decided by the data. A channel that never reported
 * video views does not get an empty Video views column, because a column of em
 * dashes reads as a failure rather than as an absence.
 */

import { Section, DataTable, StatusPill } from '../components/ui.jsx';
import { BarSeries } from '../components/charts.jsx';
import { fmtCurrencyCompact, fmtValue, EM_DASH } from '../lib/metrics.js';
import { aggregate, metric } from '../lib/metrics.js';
import { isReported } from '../lib/schema.js';
import { windowDaily, portfolioDaily, groupBy, rangeByKey } from '../lib/derive.js';

/** Metrics offered on this screen, in reading order. */
const BASE = ['spend', 'impressions', 'reach', 'clicks', 'result', 'video_views', 'engagements'];
/* Conversion rate is deliberately absent. It is results divided by clicks,
   which only means something when the goal is a conversion; this portfolio also
   carries reach, session and install goals, where the ratio is either nonsense
   or greater than one. It stays in the metric registry for Hermes to use on a
   conversion-only view. */
const DERIVED = ['ctr', 'cpc', 'cpm', 'cpr', 'frequency'];

/** A metric is shown when at least one entry in the window actually reported it. */
function presentKeys(entries, keys) {
  return keys.filter(k => {
    const m = metric(k);
    if (!m) return false;
    if (m.agg === 'ratio') return m.of.every(dep => entries.some(e => isReported(e?.[dep])));
    return entries.some(e => isReported(e?.[k]));
  });
}

export default function Actuals({ rows, currency, asOf, filters, channel }) {
  const range = rangeByKey(filters.range);

  const perRow = rows.map(r => {
    const win = windowDaily(r, filters.range, asOf);
    const vals = {};
    for (const k of [...BASE, ...DERIVED]) vals[k] = aggregate(win, k);
    return { ...r, _key: r.campaign_name, win, ...vals, days: win.length };
  });

  const allEntries = perRow.flatMap(r => r.win);
  const baseKeys = presentKeys(allEntries, BASE);
  const derivedKeys = presentKeys(allEntries, DERIVED);
  const daily = portfolioDaily(rows, filters.range, asOf);

  const platforms = groupBy(perRow, 'platform').map(([name, list]) => {
    const entries = list.flatMap(r => r.win);
    const out = { _key: name, platform: name, campaigns: list.length };
    for (const k of [...baseKeys, ...derivedKeys]) out[k] = aggregate(entries, k);
    out.status = list.some(r => r.status === 'critical') ? 'critical'
      : list.some(r => r.status === 'warn') ? 'warn'
      : list.some(r => r.status === 'good') ? 'good' : 'unknown';
    return out;
  });

  if (!rows.length) {
    return (
      <div className="empty">
        No {channel} campaign matches the current filters. Use <strong>Reset filters</strong> to widen the view.
      </div>
    );
  }

  const headline = ['spend', 'impressions', 'clicks', 'result', 'ctr', 'cpr']
    .filter(k => baseKeys.includes(k) || derivedKeys.includes(k));

  const totalsRow = {};
  for (const k of headline) totalsRow[k] = aggregate(allEntries, k);

  return (
    <>
      <div className="kpis">
        {headline.map(k => {
          const m = metric(k);
          return (
            <div className="card kpi" key={k}>
              <div className="kpi-label">{m.label.toUpperCase()}</div>
              <div className="kpi-value num">
                {fmtValue(totalsRow[k], m.format === 'currency' && k === 'spend' ? 'currencyCompact' : m.format, currency)}
              </div>
              <div className="kpi-sub"><span>{range.label.toLowerCase()}</span></div>
            </div>
          );
        })}
      </div>

      <Section title={`${channel} delivery`}
               sub={`Summed over the selected date range · ${range.label.toLowerCase()}${
                 range.days ? ` ending ${asOf}` : ''}`}>
        <div className="split">
          <div className="card">
            <div className="kpi-label">DAILY SPEND</div>
            <BarSeries points={daily} valueKey="spend" label="daily spend"
                       format="currencyCompact" currency={currency} />
          </div>
          <div className="card">
            <div className="kpi-label">DAILY RESULTS</div>
            <BarSeries points={daily} valueKey="result" label="daily results"
                       format="number" tone="info" />
          </div>
        </div>
      </Section>

      <Section title="By platform"
               sub="Ratios are recomputed from the summed components, never averaged across campaigns">
        <DataTable
          currency={currency}
          caption={`${channel} metrics by platform`}
          columns={[
            { key: 'platform', label: 'PLATFORM', align: 'left' },
            { key: 'campaigns', label: 'CAMPAIGNS', format: 'number' },
            ...[...baseKeys, ...derivedKeys].map(k => ({
              key: k, label: metric(k).label.toUpperCase(), format: metric(k).format
            })),
            { key: 'status', label: 'STATUS', render: r => <StatusPill status={r.status} /> }
          ]}
          rows={platforms}
        />
      </Section>

      <Section title="By campaign"
               sub={`${perRow.length} campaigns · metrics with no reported source are omitted rather than shown as zero`}>
        <DataTable
          currency={currency}
          caption={`${channel} metrics by campaign`}
          columns={[
            { key: 'campaign_name', label: 'CAMPAIGN', align: 'left',
              render: r => <span className="name">{r.campaign_name}</span> },
            { key: 'platform', label: 'PLATFORM', align: 'left' },
            { key: 'metric_type', label: 'METRICS GOAL', align: 'left' },
            { key: 'days', label: 'DAYS', format: 'number' },
            ...[...baseKeys, ...derivedKeys].map(k => ({
              key: k, label: metric(k).label.toUpperCase(), format: metric(k).format
            })),
            { key: 'cpr_target', label: 'TARGET CPR', format: 'currency' },
            { key: 'status', label: 'STATUS', render: r => <StatusPill status={r.status} /> }
          ]}
          rows={[...perRow].sort((a, b) => (b.spend || 0) - (a.spend || 0))}
        />
      </Section>

      <p className="footnote">
        Metrics absent from this channel's feed are not rendered.
        {' '}{[...BASE, ...DERIVED].filter(k => !baseKeys.includes(k) && !derivedKeys.includes(k)).length
          ? `Not reported here: ${[...BASE, ...DERIVED]
              .filter(k => !baseKeys.includes(k) && !derivedKeys.includes(k))
              .map(k => metric(k).label).join(', ')}. Hermes will need to map these from the real feed if they are wanted.`
          : 'Every metric in the registry is reported by this channel.'}
        {' '}Spend over the window is {fmtCurrencyCompact(aggregate(allEntries, 'spend'), currency) || EM_DASH}.
      </p>
    </>
  );
}
