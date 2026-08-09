/**
 * Breakdowns — the audience and placement dimensions the platforms report.
 *
 * One honest caveat is stated on the screen rather than buried: breakdowns
 * arrive as flight-to-date totals, so the date range does not apply to them.
 * Silently reusing the range here would produce a number that looks like a
 * seven-day slice and is not one.
 */

import { useMemo } from 'react';
import { Section, DataTable } from '../components/ui.jsx';
import { ShareBar } from '../components/charts.jsx';
import { fmtPercent, fmtCurrencyCompact, metric } from '../lib/metrics.js';
import { isReported } from '../lib/schema.js';
import { breakdownTotals } from '../lib/derive.js';

const COLUMNS = ['spend', 'impressions', 'clicks', 'result', 'ctr', 'cpc', 'cpm', 'cpr'];

export default function Breakdowns({ rows, currency, dimensions, filters, setFilter }) {
  const dim = dimensions.includes(filters.dim) ? filters.dim : dimensions[0];

  const data = useMemo(
    () => (dim ? breakdownTotals(rows, dim) : []), [rows, dim]);

  const maxShare = data.reduce((a, r) => Math.max(a, r.share || 0), 0);
  const contributing = rows.filter(r => Array.isArray(r.breakdowns?.[dim])).length;

  const top = data.filter(r => isReported(r.spend)).slice(0, 5);

  if (!dimensions.length) {
    return (
      <div className="empty">
        No campaign in this payload carries a <code>breakdowns</code> object.
        Breakdowns are optional in schema v2; the rest of the console works without them.
      </div>
    );
  }

  return (
    <>
      <div className="dim-tabs" role="tablist" aria-label="Breakdown dimension">
        {dimensions.map(d => (
          <button key={d} type="button" role="tab"
                  aria-selected={d === dim}
                  className={d === dim ? 'active' : ''}
                  onClick={() => setFilter({ dim: d })}>
            {d}
          </button>
        ))}
      </div>

      <div className="kpis kpis-4">
        {top.slice(0, 4).map((r, i) => (
          <div className="card kpi" key={r.dimension}>
            <div className="kpi-label">{i === 0 ? `TOP ${dim.toUpperCase()}` : `#${i + 1} ${dim.toUpperCase()}`}</div>
            <div className="kpi-value num">{r.dimension}</div>
            <div className="kpi-sub">
              <span>{fmtCurrencyCompact(r.spend, currency)}</span>
              <span>{fmtPercent(r.share)} of spend</span>
            </div>
          </div>
        ))}
      </div>

      <Section title={`${dim} breakdown`}
               sub={`Summed across ${contributing} of ${rows.length} campaigns in view`}
               right={<span className="muted">Flight to date — the date range does not apply to breakdowns</span>}>
        <DataTable
          currency={currency}
          caption={`${dim} breakdown across the campaigns in view`}
          empty={`No campaign in view reports a ${dim} breakdown.`}
          columns={[
            { key: 'dimension', label: dim.toUpperCase(), align: 'left' },
            { key: 'share', label: 'SHARE OF SPEND', align: 'left',
              render: r => <ShareBar pct={r.share} max={maxShare} /> },
            { key: 'sharePct', label: 'SHARE', render: r => fmtPercent(r.share) },
            ...COLUMNS.map(k => ({
              key: k, label: metric(k).label.toUpperCase(), format: metric(k).format
            })),
            { key: 'campaigns', label: 'CAMPAIGNS', format: 'number' }
          ]}
          rows={data}
        />
      </Section>

      <p className="footnote">
        Every ratio here is recomputed from the summed components of the segments, so a segment with
        a hundred impressions cannot pull the blended CTR around as hard as one with a million.
        Segments a platform did not report are absent rather than zero, which is why the shares in a
        dimension need not reach 100%.
      </p>
    </>
  );
}
