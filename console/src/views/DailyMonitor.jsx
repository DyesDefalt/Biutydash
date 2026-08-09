/**
 * Daily Monitor — yesterday against plan, campaign by campaign.
 *
 * This is the screen README.md specifies most precisely: expected daily spend,
 * yesterday's spend, the gap in rupiah and in percent, the pacing status, and
 * the same treatment for KPI and cost per result. Everything on it is a
 * comparison; nothing on it is a total.
 */

import { Section, DataTable, StatusPill, Sparkline } from '../components/ui.jsx';
import { fmtCurrency, fmtSignedPercent, fmtCurrencyCompact, EM_DASH } from '../lib/metrics.js';
import { isReported } from '../lib/schema.js';
import { totals } from '../lib/derive.js';

function count(rows, key, status) {
  return rows.filter(r => r[key] === status).length;
}

export default function DailyMonitor({ rows, currency, asOf }) {
  const t = totals(rows);
  const gap = isReported(t.yesterdaySpend) && isReported(t.expectedDailySpend)
    ? t.yesterdaySpend - t.expectedDailySpend : null;
  const gapPct = isReported(gap) && t.expectedDailySpend > 0
    ? (gap / t.expectedDailySpend) * 100 : null;

  const live = rows.filter(r => r.lifecycle === 'running');
  const dormant = rows.filter(r => r.lifecycle !== 'running');

  return (
    <>
      <div className="kpis kpis-4">
        <div className="card kpi kpi-hero">
          <div className="kpi-label">YESTERDAY SPEND</div>
          <div className="kpi-value num">{fmtCurrencyCompact(t.yesterdaySpend, currency)}</div>
          <div className="kpi-sub">
            <span>vs {fmtCurrencyCompact(t.expectedDailySpend, currency)} expected</span>
            <span className={`delta ${gapPct > 0 ? 'up' : gapPct < 0 ? 'down' : ''}`}>
              {fmtSignedPercent(gapPct)}
            </span>
          </div>
        </div>
        <div className="card kpi">
          <div className="kpi-label">SPEND GAP</div>
          <div className="kpi-value num">{isReported(gap) ? fmtCurrency(gap, currency) : EM_DASH}</div>
          <div className="kpi-sub"><span>Positive is overspend against the booked daily figure</span></div>
        </div>
        <div className="card kpi">
          <div className="kpi-label">YESTERDAY RESULTS</div>
          <div className="kpi-value num">
            {isReported(t.yesterdayResult) ? Math.round(t.yesterdayResult).toLocaleString('id-ID') : EM_DASH}
          </div>
          <div className="kpi-sub"><span>Across {live.length} campaigns live on {asOf}</span></div>
        </div>
        <div className="card kpi">
          <div className="kpi-label">CAMPAIGNS OFF PACE</div>
          <div className="kpi-value num">
            {count(rows, 'pacingStatus', 'critical') + count(rows, 'pacingStatus', 'warn')}
          </div>
          <div className="kpi-sub">
            <StatusPill status="critical" label={`${count(rows, 'pacingStatus', 'critical')} critical`} />
            <StatusPill status="warn" label={`${count(rows, 'pacingStatus', 'warn')} warning`} />
            <StatusPill status="good" label={`${count(rows, 'pacingStatus', 'good')} on track`} />
          </div>
        </div>
      </div>

      <Section title="Daily Monitor"
               sub="Yesterday against expected daily spend, with KPI-to-date and cost per result alongside">
        <DataTable
          currency={currency}
          caption="Yesterday spend, spend gap, pacing status, KPI and cost per result by campaign"
          empty="No campaign matches these filters."
          columns={[
            { key: 'campaign_name', label: 'CAMPAIGN', align: 'left',
              render: r => <span className="name">{r.campaign_name}</span> },
            { key: 'platform', label: 'PLATFORM', align: 'left' },
            { key: 'channel', label: 'CHANNEL', align: 'left' },
            { key: 'campaign_group', label: 'CAMPAIGN GROUP', align: 'left' },
            { key: 'metric_type', label: 'METRICS GOAL', align: 'left' },
            { key: 'planned_budget', label: 'PLANNED BUDGET', format: 'currencyCompact' },
            { key: 'expected_daily_spend', label: 'EXPECTED DAILY', format: 'currency' },
            { key: 'yesterday_spend', label: 'YESTERDAY SPEND', format: 'currency' },
            { key: 'spendGap', label: 'GAP (RP)', render: r => fmtCurrency(r.spendGap, currency) },
            { key: 'spendGapPct', label: 'GAP %', render: r => fmtSignedPercent(r.spendGapPct) },
            { key: 'pacingStatus', label: 'PACING STATUS',
              render: r => <StatusPill status={r.pacingStatus} label={r.pacing?.label} /> },
            { key: 'planned_kpi', label: 'PLANNED KPI', format: 'number' },
            { key: 'expectedKpiToDate', label: 'EXPECTED KPI TO DATE', format: 'number' },
            { key: 'actual_result_to_date', label: 'ACTUAL KPI', format: 'number' },
            { key: 'cpr_target', label: 'TARGET CPR', format: 'currency' },
            { key: 'actualCpr', label: 'ACTUAL CPR', format: 'currency' },
            { key: 'cprStatus', label: 'CPR STATUS',
              render: r => <StatusPill status={r.cprStatus} label={r.cpr?.label} /> },
            { key: 'spark', label: 'LAST DAYS', align: 'left',
              render: r => <Sparkline values={(r.daily || []).map(d => d.spend)} /> }
          ]}
          rows={[...live].sort((a, b) =>
            Math.abs(b.spendGapPct || 0) - Math.abs(a.spendGapPct || 0))}
        />
      </Section>

      {dormant.length ? (
        <Section title="Not pacing today"
                 sub="Campaigns outside their flight window. They are excluded from the alert engine rather than reported as underspending.">
          <DataTable
            currency={currency}
            caption="Campaigns outside their flight window"
            columns={[
              { key: 'campaign_name', label: 'CAMPAIGN', align: 'left',
                render: r => <span className="name">{r.campaign_name}</span> },
              { key: 'platform', label: 'PLATFORM', align: 'left' },
              { key: 'lifecycle', label: 'FLIGHT STATE', align: 'left' },
              { key: 'start_date', label: 'START', align: 'left' },
              { key: 'end_date', label: 'END', align: 'left' },
              { key: 'planned_budget', label: 'PLANNED BUDGET', format: 'currencyCompact' },
              { key: 'actual_spend_to_date', label: 'SPEND TO DATE', format: 'currencyCompact' }
            ]}
            rows={dormant}
          />
        </Section>
      ) : null}
    </>
  );
}
