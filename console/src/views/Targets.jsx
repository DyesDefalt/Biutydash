/**
 * KPI Targets — the plan, stated plainly.
 *
 * This screen answers "what did we commit to" and nothing else. Actuals are
 * deliberately absent: when plan and delivery sit in the same table people read
 * the gap and stop checking whether the plan itself is right, which is the
 * question this screen exists for.
 */

import { Section, DataTable, StatusPill } from '../components/ui.jsx';
import { fmtDate, fmtCurrencyCompact, EM_DASH } from '../lib/metrics.js';
import { isReported } from '../lib/schema.js';
import { totals, groupBy } from '../lib/derive.js';

export default function Targets({ rows, currency, asOf }) {
  const t = totals(rows);

  const planRows = rows.map(r => ({
    ...r,
    flight: `${fmtDate(r.start_date)} → ${fmtDate(r.end_date)}`,
    days: r.progress ? r.progress.totalDays : null,
    impliedDaily: isReported(r.planned_budget) && r.progress?.totalDays
      ? r.planned_budget / r.progress.totalDays : null
  }));

  const byGroup = groupBy(rows, 'campaign_group').map(([name, list]) => {
    const g = totals(list);
    return {
      _key: name, group: name, campaigns: g.campaigns,
      plannedBudget: g.plannedBudget, plannedKpi: g.plannedKpi,
      impliedCpr: isReported(g.plannedBudget) && isReported(g.plannedKpi) && g.plannedKpi > 0
        ? g.plannedBudget / g.plannedKpi : null,
      goals: [...new Set(list.map(r => r.metric_type))].sort().join(', ')
    };
  });

  return (
    <>
      <div className="kpis kpis-4">
        <div className="card kpi">
          <div className="kpi-label">PLANNED BUDGET</div>
          <div className="kpi-value num">{fmtCurrencyCompact(t.plannedBudget, currency)}</div>
          <div className="kpi-sub"><span>{t.campaigns} campaigns · {byGroup.length} groups</span></div>
        </div>
        <div className="card kpi">
          <div className="kpi-label">PLANNED KPI</div>
          <div className="kpi-value num">
            {isReported(t.plannedKpi) ? Math.round(t.plannedKpi).toLocaleString('id-ID') : EM_DASH}
          </div>
          <div className="kpi-sub"><span>Summed across mixed goals; read per group below</span></div>
        </div>
        <div className="card kpi">
          <div className="kpi-label">IMPLIED COST PER RESULT</div>
          <div className="kpi-value num">
            {isReported(t.plannedBudget) && isReported(t.plannedKpi) && t.plannedKpi > 0
              ? fmtCurrencyCompact(t.plannedBudget / t.plannedKpi, currency) : EM_DASH}
          </div>
          <div className="kpi-sub"><span>Plan budget ÷ plan KPI, not an average of targets</span></div>
        </div>
        <div className="card kpi">
          <div className="kpi-label">EXPECTED DAILY SPEND</div>
          <div className="kpi-value num">{fmtCurrencyCompact(t.expectedDailySpend, currency)}</div>
          <div className="kpi-sub"><span>As booked, across campaigns live on {fmtDate(asOf)}</span></div>
        </div>
      </div>

      <Section title="Plan by campaign group"
               sub="Mixed goals are listed rather than merged; a session and an install are not interchangeable">
        <DataTable
          currency={currency}
          caption="Planned budget and KPI by campaign group"
          columns={[
            { key: 'group', label: 'CAMPAIGN GROUP', align: 'left' },
            { key: 'goals', label: 'METRICS GOAL', align: 'left' },
            { key: 'campaigns', label: 'CAMPAIGNS', format: 'number' },
            { key: 'plannedBudget', label: 'PLANNED BUDGET', format: 'currencyCompact' },
            { key: 'plannedKpi', label: 'PLANNED KPI', format: 'number' },
            { key: 'impliedCpr', label: 'IMPLIED CPR', format: 'currency' }
          ]}
          rows={byGroup}
        />
      </Section>

      <Section title="Plan by campaign"
               sub="Flight window, committed budget, target KPI and target cost per result">
        <DataTable
          currency={currency}
          caption="Planned budget, KPI and cost per result by campaign"
          columns={[
            { key: 'campaign_name', label: 'CAMPAIGN', align: 'left',
              render: r => <span className="name">{r.campaign_name}</span> },
            { key: 'platform', label: 'PLATFORM', align: 'left' },
            { key: 'channel', label: 'CHANNEL', align: 'left' },
            { key: 'campaign_group', label: 'CAMPAIGN GROUP', align: 'left' },
            { key: 'metric_type', label: 'METRICS GOAL', align: 'left' },
            { key: 'flight', label: 'FLIGHT', align: 'left' },
            { key: 'days', label: 'DAYS', format: 'number' },
            { key: 'planned_budget', label: 'PLANNED BUDGET', format: 'currency' },
            { key: 'expected_daily_spend', label: 'EXPECTED DAILY', format: 'currency' },
            { key: 'impliedDaily', label: 'BUDGET ÷ DAYS', format: 'currency' },
            { key: 'planned_kpi', label: 'PLANNED KPI', format: 'number' },
            { key: 'cpr_target', label: 'TARGET CPR', format: 'currency' },
            { key: 'lifecycle', label: 'FLIGHT STATE', align: 'left',
              render: r => <StatusPill status={r.lifecycle === 'running' ? 'good' : 'unknown'}
                                       label={r.lifecycle} /> }
          ]}
          rows={planRows}
        />
      </Section>

      <p className="footnote">
        <strong>Budget ÷ days</strong> is shown next to the booked <strong>expected daily</strong> because
        the two disagree whenever a flight was re-planned mid-way. Neither is corrected here; a
        difference is a question for the plan owner, not something a dashboard should quietly resolve.
      </p>
    </>
  );
}
