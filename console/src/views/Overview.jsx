/**
 * Overview — what the portfolio looks like this morning.
 *
 * Ordered by how a media team actually reads it: how much money is committed
 * and how much of it has gone, then which groups are off plan, then what needs
 * a decision today, then the shape of the last few days.
 */

import { KpiCard, Section, DataTable, StatusPill, PacingBar, Sparkline } from '../components/ui.jsx';
import { FindingRow } from '../components/findings.jsx';
import { BarSeries } from '../components/charts.jsx';
import { fmtCurrencyCompact, fmtSignedPercent, fmtPercent, EM_DASH } from '../lib/metrics.js';
import { isReported } from '../lib/schema.js';
import { totals, groupBy, portfolioDaily, rangeByKey } from '../lib/derive.js';
import { summarise } from '../lib/engine.js';

export default function Overview({ rows, asOf, currency, analysis, filters }) {
  const t = totals(rows);
  const s = summarise(analysis.findings);
  const daily = portfolioDaily(rows, filters.range, asOf);
  const range = rangeByKey(filters.range);

  const varPct = isReported(t.spend) && isReported(t.expectedSpendToDate) && t.expectedSpendToDate > 0
    ? ((t.spend - t.expectedSpendToDate) / t.expectedSpendToDate) * 100 : null;

  const kpiPct = isReported(t.results) && isReported(t.expectedKpiToDate) && t.expectedKpiToDate > 0
    ? ((t.results - t.expectedKpiToDate) / t.expectedKpiToDate) * 100 : null;

  const expectedDailyTotal = t.expectedDailySpend;

  const groups = groupBy(rows, 'campaign_group').map(([name, list]) => {
    const g = totals(list);
    const gVar = isReported(g.spend) && g.expectedSpendToDate > 0
      ? ((g.spend - g.expectedSpendToDate) / g.expectedSpendToDate) * 100 : null;
    const status = !isReported(gVar) ? 'unknown'
      : Math.abs(gVar) > 20 ? 'critical' : Math.abs(gVar) > 10 ? 'warn' : 'good';
    return {
      _key: name, group: name, campaigns: g.campaigns,
      plannedBudget: g.plannedBudget, spend: g.spend,
      absorbedPct: g.absorbedPct, expectedPct: g.expectedPct,
      variancePct: gVar, results: g.results, cpr: g.cpr, status
    };
  });

  const attention = analysis.findings.filter(f => f.severity !== 'info').slice(0, 6);

  return (
    <>
      <div className="kpis">
        <KpiCard label="PLANNED BUDGET" value={t.plannedBudget} format="currencyCompact"
                 currency={currency} sub={`${t.campaigns} campaigns in view`} />
        <KpiCard label="SPEND TO DATE" value={t.spend} format="currencyCompact" currency={currency}
                 sub={`vs ${fmtCurrencyCompact(t.expectedSpendToDate, currency)} expected`}
                 delta={varPct} />
        <KpiCard label="BUDGET ABSORBED" value={fmtPercent(t.absorbedPct)}
                 sub={`${fmtPercent(t.expectedPct)} expected by ${asOf || EM_DASH}`}
                 status={!isReported(varPct) ? 'unknown'
                   : Math.abs(varPct) > 20 ? 'critical' : Math.abs(varPct) > 10 ? 'warn' : 'good'} />
        <KpiCard label="RESULTS TO DATE" value={t.results} format="number"
                 sub={`vs ${isReported(t.expectedKpiToDate) ? Math.round(t.expectedKpiToDate).toLocaleString('id-ID') : EM_DASH} expected`}
                 delta={kpiPct} />
        <KpiCard label="COST PER RESULT" value={t.cpr} format="currency" currency={currency}
                 sub="Recomputed from summed spend and results" />
        <KpiCard label="NEEDS ATTENTION" value={s.critical + s.warn} format="number"
                 sub={`${s.critical} critical · ${s.warn} warning`}
                 status={s.critical ? 'critical' : s.warn ? 'warn' : 'good'} />
      </div>

      <Section title="Budget pacing by campaign group"
               sub="Absorbed against the share of the plan the flight implies by today"
               right={<span className="muted">Variance beyond ±10% is a warning, ±20% critical</span>}>
        <DataTable
          currency={currency}
          caption="Budget absorption by campaign group"
          columns={[
            { key: 'group', label: 'CAMPAIGN GROUP', align: 'left' },
            { key: 'campaigns', label: 'CAMPAIGNS', format: 'number' },
            { key: 'plannedBudget', label: 'PLANNED', format: 'currencyCompact' },
            { key: 'spend', label: 'SPENT', format: 'currencyCompact' },
            { key: 'pace', label: 'ABSORPTION VS PLAN', align: 'left',
              render: r => <PacingBar actualPct={r.absorbedPct} expectedPct={r.expectedPct} status={r.status} /> },
            { key: 'absorbedPct', label: 'ABSORBED', format: 'percent' },
            { key: 'variancePct', label: 'VARIANCE', render: r => fmtSignedPercent(r.variancePct) },
            { key: 'results', label: 'RESULTS', format: 'number' },
            { key: 'cpr', label: 'CPR', format: 'currency' },
            { key: 'status', label: 'STATUS', render: r => <StatusPill status={r.status} /> }
          ]}
          rows={groups}
        />
      </Section>

      <Section title="Needs attention now"
               sub="The highest-ranked findings; the full feed is on Insights / Alerts"
               right={<a className="ghost-link" href="#/insights">Open Insights / Alerts →</a>}>
        {attention.length ? (
          <div className="findings">
            {attention.map(f => <FindingRow key={f.id + f.priority} finding={f} currency={currency} />)}
          </div>
        ) : (
          <div className="empty">Nothing above informational in this slice of the portfolio.</div>
        )}
      </Section>

      <Section title="Performance trend"
               sub={`Daily spend against the expected daily total · ${range.label.toLowerCase()}`}>
        <div className="split">
          <div className="card">
            <div className="kpi-label">DAILY SPEND</div>
            <BarSeries points={daily} valueKey="spend" label="daily spend"
                       format="currencyCompact" currency={currency}
                       planLine={expectedDailyTotal} />
          </div>
          <div className="card">
            <div className="kpi-label">DAILY RESULTS</div>
            <BarSeries points={daily} valueKey="result" label="daily results"
                       format="number" tone="info" />
          </div>
        </div>
      </Section>

      <Section title="Campaign watchlist"
               sub="Every campaign in view, worst first"
               right={<a className="ghost-link" href="#/monitor">Open Daily Monitor →</a>}>
        <DataTable
          currency={currency}
          caption="Campaign watchlist"
          columns={[
            { key: 'campaign_name', label: 'CAMPAIGN', align: 'left',
              render: r => <span className="name">{r.campaign_name}</span> },
            { key: 'platform', label: 'PLATFORM', align: 'left' },
            { key: 'metric_type', label: 'METRICS GOAL', align: 'left' },
            { key: 'actual_spend_to_date', label: 'SPEND', format: 'currencyCompact' },
            { key: 'absorbedPct', label: 'ABSORBED', format: 'percent' },
            { key: 'actual_result_to_date', label: 'RESULTS', format: 'number' },
            { key: 'actualCpr', label: 'CPR', format: 'currency' },
            { key: 'trend', label: 'SPEND TREND', align: 'left',
              render: r => <Sparkline values={(r.daily || []).map(d => d.spend)} /> },
            { key: 'status', label: 'STATUS', render: r => <StatusPill status={r.status} /> }
          ]}
          rows={[...rows].sort((a, b) =>
            rankStatus(b.status) - rankStatus(a.status) ||
            (b.actual_spend_to_date || 0) - (a.actual_spend_to_date || 0))}
        />
      </Section>
    </>
  );
}

const ORDER = { unknown: 0, good: 1, warn: 2, critical: 3 };
function rankStatus(s) { return ORDER[s] ?? 0; }
