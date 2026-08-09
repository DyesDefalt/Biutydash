/**
 * Two small charts, drawn as plain SVG.
 *
 * A charting library would be a dependency, a bundle and a theming problem for
 * two shapes that are twenty lines each. Both are deliberately plain: a bar
 * chart with an optional plan line, and a share bar. Neither has a gradient, and
 * neither draws a value it does not have — a day with no data leaves a gap
 * rather than a zero-height bar sitting on the axis.
 */

import { isReported } from '../lib/schema.js';
import { fmtValue, fmtDate, EM_DASH } from '../lib/metrics.js';

/**
 * Daily bars with an optional expected-daily reference line.
 * The line is what makes the chart worth showing: bars alone say how much was
 * spent, bars against plan say whether that was right.
 */
export function BarSeries({ points, valueKey = 'spend', label, format = 'currency',
                            currency = 'Rp', planLine = null, tone = 'mint', height = 132 }) {
  const usable = (points || []).filter(p => isReported(p?.[valueKey]));
  if (usable.length < 2) {
    return <div className="empty small">Not enough daily data to draw {label || valueKey}.</div>;
  }

  const values = usable.map(p => p[valueKey]);
  const top = Math.max(...values, isReported(planLine) ? planLine : 0) * 1.12 || 1;
  const W = 720, H = height, PAD_B = 18;
  const n = points.length;
  const slot = W / n;
  const bw = Math.max(3, Math.min(28, slot * 0.62));

  const planY = isReported(planLine) ? (H - PAD_B) - (planLine / top) * (H - PAD_B) : null;

  return (
    <div className="chart">
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img"
           aria-label={`${label || valueKey} by day${isReported(planLine) ? ', against the expected daily figure' : ''}`}>
        {planY != null ? (
          <>
            <line className="plan-line" x1="0" x2={W} y1={planY} y2={planY} />
            <text className="plan-tag" x="4" y={Math.max(10, planY - 5)}>
              plan {fmtValue(planLine, format, currency)}
            </text>
          </>
        ) : null}
        {points.map((p, i) => {
          const v = p?.[valueKey];
          const x = i * slot + (slot - bw) / 2;
          if (!isReported(v)) {
            return <rect key={p?.date || i} className="bar-gap" x={x} y={H - PAD_B - 2}
                         width={bw} height={2} />;
          }
          const h = Math.max(1, (v / top) * (H - PAD_B));
          const over = isReported(planLine) && v > planLine;
          return (
            <rect key={p.date || i} className={`bar-col ${over ? 'over' : tone}`}
                  x={x} y={H - PAD_B - h} width={bw} height={h} rx="2">
              <title>{`${fmtDate(p.date)} — ${fmtValue(v, format, currency)}`}</title>
            </rect>
          );
        })}
        <line className="axis" x1="0" x2={W} y1={H - PAD_B} y2={H - PAD_B} />
      </svg>
      <div className="chart-axis">
        <span>{fmtDate(points[0]?.date)}</span>
        <span>{fmtDate(points[points.length - 1]?.date)}</span>
      </div>
    </div>
  );
}

/** Share of spend, as a proportion of the largest segment rather than of 100%,
 *  so small segments stay visible and comparable. */
export function ShareBar({ pct, max = 100 }) {
  if (!isReported(pct)) return <span className="muted">{EM_DASH}</span>;
  const w = max > 0 ? Math.max(1.5, (pct / max) * 100) : 0;
  return (
    <span className="share" role="img" aria-label={`${pct.toFixed(1)} percent of spend`}>
      <i style={{ width: `${w}%` }} />
    </span>
  );
}
