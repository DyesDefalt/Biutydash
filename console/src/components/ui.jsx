/**
 * Shared presentation pieces.
 *
 * Two rules run through all of them:
 *   - a value that was never reported renders as an em dash, never as zero;
 *   - state is carried by shape as well as colour (a pill has a label, a bar has
 *     a marker), so severity survives a monochrome print or a colour-blind
 *     reader.
 */
import { fmtValue, fmtSignedPercent, EM_DASH } from '../lib/metrics.js';
import { isReported } from '../lib/schema.js';

export function StatusPill({ status, label }) {
  const text = label || { good: 'On track', warn: 'Warning', critical: 'Critical', unknown: 'No data' }[status] || status;
  return <span className={`pill pill-${status}`}>{text}</span>;
}

export function Severity({ level }) {
  return <span className={`sev sev-${level}`}>{level}</span>;
}

/** A KPI card. `delta` is optional and signed; `sub` carries the qualifier. */
export function KpiCard({ label, value, format = 'number', currency = 'Rp', sub, delta, status, hero }) {
  return (
    <div className={`card kpi${hero ? ' kpi-hero' : ''}`}>
      <div className="kpi-label">{label}</div>
      <div className="kpi-value num">
        {typeof value === 'string' ? value : fmtValue(value, format, currency)}
      </div>
      <div className="kpi-sub">
        {status ? <StatusPill status={status} /> : null}
        {isReported(delta) ? (
          <span className={`delta ${delta > 0 ? 'up' : delta < 0 ? 'down' : ''}`}>
            {fmtSignedPercent(delta)}
          </span>
        ) : null}
        {sub ? <span>{sub}</span> : null}
      </div>
    </div>
  );
}

/**
 * Pacing bar. The plan sits at a fixed marker and the fill shows actual
 * progress against it, so "ahead" and "behind" are read as position rather than
 * inferred from a percentage.
 */
export function PacingBar({ actualPct, expectedPct, status }) {
  if (!isReported(actualPct)) return <div className="bar bar-empty" aria-hidden="true" />;
  const a = Math.max(0, Math.min(140, actualPct));
  const e = Math.max(0, Math.min(140, expectedPct ?? 0));
  return (
    <div className="bar" role="img"
         aria-label={`${a.toFixed(0)} percent absorbed against ${e.toFixed(0)} percent expected`}>
      <i className={`bar-fill bar-${status}`} style={{ width: `${(a / 140) * 100}%` }} />
      <i className="bar-plan" style={{ left: `${(e / 140) * 100}%` }} title="Expected by now" />
    </div>
  );
}

/** Inline sparkline. No library: it is a polyline over a fixed viewBox. */
export function Sparkline({ values, tone = 'mint' }) {
  const pts = (values || []).filter(isReported);
  if (pts.length < 2) return <span className="spark-empty">{EM_DASH}</span>;
  const max = Math.max(...pts), min = Math.min(...pts);
  const span = max - min || Math.abs(max) || 1;
  const W = 104, H = 26;
  const d = pts.map((v, i) => {
    const x = (i / (pts.length - 1)) * W;
    const y = H - 3 - ((v - min) / span) * (H - 6);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(' ');
  return (
    <svg className={`spark spark-${tone}`} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
      <polyline points={d} />
    </svg>
  );
}

/**
 * A cell with no declared format is text: a campaign group or a platform name
 * must print itself, not be pushed through a number formatter that would turn
 * every label into an em dash.
 */
function cellText(v) {
  if (v === null || v === undefined || v === '') return EM_DASH;
  return String(v);
}

/**
 * Dense table. Columns declare their own formatting and alignment; a cell whose
 * value is not reported prints the em dash from fmtValue rather than 0.
 *
 * The first column is sticky. These tables are deliberately wide — README.md
 * asks for seventeen fields on a campaign row — and a horizontal scroll that
 * takes the campaign name off screen leaves the reader looking at numbers with
 * nothing to attach them to.
 */
export function DataTable({ columns, rows, currency = 'Rp', empty = 'Nothing matches these filters.', caption }) {
  if (!rows?.length) return <div className="empty">{empty}</div>;
  return (
    <div className="table-wrap">
      <table>
        {caption ? <caption className="sr-only">{caption}</caption> : null}
        <thead>
          <tr>{columns.map((c, ci) => (
            <th key={c.key} scope="col"
                className={`${c.align === 'left' ? 'txt' : ''}${ci === 0 ? ' stick' : ''}`}>
              {c.label}
            </th>
          ))}</tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r._key || i}>
              {columns.map((c, ci) => (
                <td key={c.key}
                    className={`${c.align === 'left' ? 'txt' : 'num'}${ci === 0 ? ' stick' : ''}`}>
                  {c.render ? c.render(r)
                    : c.format ? fmtValue(r[c.key], c.format, currency)
                    : cellText(r[c.key])}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Section({ title, sub, right, children, id }) {
  return (
    <section className="section" id={id}>
      <div className="section-head">
        <div>
          <h2>{title}</h2>
          {sub ? <p>{sub}</p> : null}
        </div>
        {right ? <div className="section-right">{right}</div> : null}
      </div>
      {children}
    </section>
  );
}

/**
 * Every number a finding rests on, shown rather than asserted.
 *
 * How each figure is formatted comes from the finding's own `formats` map, not
 * from guessing at the key name: `actual` is rupiah in a cost-per-result finding
 * and a count of installs in a KPI one, and a guess gets one of them wrong.
 */
export function Evidence({ evidence, formats = {}, currency = 'Rp' }) {
  const entries = Object.entries(evidence || {}).filter(([, v]) => v !== null && v !== undefined);
  if (!entries.length) return null;
  const fmt = (k, v) => {
    if (typeof v !== 'number') return String(v);
    if (formats[k]) return fmtValue(v, formats[k], currency);
    if (/pct$|Pct$/i.test(k)) return `${v.toFixed(1)}%`;
    return Number.isInteger(v) ? fmtValue(v, 'number') : v.toFixed(2);
  };
  return (
    <dl className="evidence">
      {entries.map(([k, v]) => (
        <div key={k}>
          <dt>{k.replace(/([A-Z])/g, ' $1').replace(/^./, s => s.toUpperCase())}</dt>
          <dd className="num">{fmt(k, v)}</dd>
        </div>
      ))}
    </dl>
  );
}
