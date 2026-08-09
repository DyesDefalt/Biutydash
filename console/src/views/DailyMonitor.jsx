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

export default function DailyMonitor({ rows, currency, asOf, analysis }) {
  const t = totals(rows);
  // Against the seasonally adjusted expectation, not the flat booked figure:
  // a Sunday compared to a flat daily budget reads as underspending on every
  // campaign at once, which is a weekly wave of alerts that are all false.
  const expectedAdj = rows.reduce(
    (a, r) => a + (isReported(r.expectedDailyAdjusted) ? r.expectedDailyAdjusted : 0), 0) || null;
  const gap = isReported(t.yesterdaySpend) && isReported(expectedAdj)
    ? t.yesterdaySpend - expectedAdj : null;
  const gapPct = isReported(gap) && expectedAdj > 0
    ? (gap / expectedAdj) * 100 : null;
  const profile = analysis?.profile;
  const judged = rows.find(r => r.pacing)?.pacing;

  const live = rows.filter(r => r.lifecycle === 'running');
  const dormant = rows.filter(r => r.lifecycle !== 'running');

  return (
    <>
      <div className="kpis kpis-4">
        <div className="card kpi kpi-hero">
          <div className="kpi-label">YESTERDAY SPEND</div>
          <div className="kpi-value num">{fmtCurrencyCompact(t.yesterdaySpend, currency)}</div>
          <div className="kpi-sub">
            <span>vs {fmtCurrencyCompact(expectedAdj, currency)} expected</span>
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
               sub="Yesterday against expected daily spend, with KPI-to-date and cost per result alongside"
               right={<span className="muted">Scroll the table sideways for the KPI and cost columns</span>}>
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
            { key: 'expected_daily_spend', label: 'EXPECTED DAILY (BOOKED)', format: 'currency' },
            { key: 'expectedDailyAdjusted', label: 'EXPECTED (SEASONAL)', format: 'currency' },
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

      {profile?.usable && judged?.seasonal ? (
        <p className="footnote">
          <strong>Expected (seasonal)</strong> is the booked daily budget multiplied by a day-of-week
          factor of {judged.dowFactor.toFixed(2)} for the day being judged, fitted across every
          campaign in the payload ({profile.observations} campaign-days). Delivery is not flat across
          the week, and comparing a weekend against a flat budget marks the whole portfolio as
          underpacing every weekend. The booked figure is shown alongside so the number that was
          agreed is never hidden by the number being used.
        </p>
      ) : profile && !profile.usable ? (
        <p className="footnote">
          Not enough history to fit a day-of-week profile yet, so pacing is judged against the flat
          booked daily budget. Expect weekend days to read as underpacing until there are at least
          three observations of each weekday.
        </p>
      ) : null}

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
