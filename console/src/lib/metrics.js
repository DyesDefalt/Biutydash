/**
 * Metric registry and formatting.
 *
 * Every metric declares how it aggregates. This is not bookkeeping: summing a
 * ratio is the single most common way an ads dashboard reports a number that is
 * quietly wrong. A CTR of 2% and a CTR of 4% do not make 6%, and they do not
 * make 3% either unless both rows had the same impressions. Ratios are always
 * recomputed from their summed components.
 */

import { isReported } from './schema.js';

export const AGG = { SUM: 'sum', RATIO: 'ratio', AVG: 'avg' };

/**
 * key      field on a row or daily entry
 * agg      how to combine across rows
 * of       for RATIO: [numerator, denominator] and an optional scale
 * format   how to render
 * better   which direction is good, used for deltas and status colour
 */
export const METRICS = [
  { key: 'spend',        label: 'Spend',            agg: AGG.SUM,   format: 'currency', better: null },
  { key: 'impressions',  label: 'Impressions',      agg: AGG.SUM,   format: 'number',   better: 'up' },
  { key: 'reach',        label: 'Reach',            agg: AGG.SUM,   format: 'number',   better: 'up' },
  { key: 'clicks',       label: 'Clicks',           agg: AGG.SUM,   format: 'number',   better: 'up' },
  { key: 'result',       label: 'Results',          agg: AGG.SUM,   format: 'number',   better: 'up' },
  { key: 'video_views',  label: 'Video views',      agg: AGG.SUM,   format: 'number',   better: 'up' },
  { key: 'engagements',  label: 'Engagements',      agg: AGG.SUM,   format: 'number',   better: 'up' },

  { key: 'ctr',   label: 'CTR',        agg: AGG.RATIO, of: ['clicks', 'impressions'], scale: 100, format: 'percent',  better: 'up' },
  { key: 'cpc',   label: 'CPC',        agg: AGG.RATIO, of: ['spend', 'clicks'],                    format: 'currency', better: 'down' },
  { key: 'cpm',   label: 'CPM',        agg: AGG.RATIO, of: ['spend', 'impressions'], scale: 1000,  format: 'currency', better: 'down' },
  { key: 'cpr',   label: 'Cost / result', agg: AGG.RATIO, of: ['spend', 'result'],                 format: 'currency', better: 'down' },
  { key: 'cvr',   label: 'Conv. rate', agg: AGG.RATIO, of: ['result', 'clicks'],      scale: 100,  format: 'percent',  better: 'up' },
  { key: 'frequency', label: 'Frequency', agg: AGG.RATIO, of: ['impressions', 'reach'],            format: 'ratio',    better: null }
];

const BY_KEY = Object.fromEntries(METRICS.map(m => [m.key, m]));
export function metric(key) { return BY_KEY[key] || null; }

/**
 * Aggregate a list of records for one metric.
 * Returns null when nothing was reported, so "no data" survives all the way to
 * the em dash instead of arriving as a confident zero.
 */
export function aggregate(records, key) {
  const m = BY_KEY[key];
  if (!m) return null;

  if (m.agg === AGG.RATIO) {
    const [numKey, denKey] = m.of;
    const num = aggregate(records, numKey);
    const den = aggregate(records, denKey);
    if (!isReported(num) || !isReported(den) || den === 0) return null;
    return (num / den) * (m.scale || 1);
  }

  let total = 0;
  let seen = 0;
  for (const r of records || []) {
    const v = r?.[key];
    if (isReported(v)) { total += v; seen++; }
  }
  if (!seen) return null;
  return m.agg === AGG.AVG ? total / seen : total;
}

/* ---------- formatting ---------- */

export const EM_DASH = '—';

const idr = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 });
const idr2 = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 2 });

export function fmtCurrency(v, currency = 'Rp') {
  if (!isReported(v)) return EM_DASH;
  return `${currency}${idr.format(Math.round(v))}`;
}

/** Compact form for headline cards, where Rp 170.930.900 is unreadable. */
export function fmtCurrencyCompact(v, currency = 'Rp') {
  if (!isReported(v)) return EM_DASH;
  const abs = Math.abs(v);
  if (abs >= 1e12) return `${currency}${idr2.format(v / 1e12)}T`;
  if (abs >= 1e9)  return `${currency}${idr2.format(v / 1e9)}M`;   // miliar
  if (abs >= 1e6)  return `${currency}${idr2.format(v / 1e6)}jt`;  // juta
  if (abs >= 1e3)  return `${currency}${idr.format(Math.round(v / 1e3))}rb`;
  return `${currency}${idr.format(Math.round(v))}`;
}

export function fmtNumber(v) {
  return isReported(v) ? idr.format(Math.round(v)) : EM_DASH;
}

export function fmtPercent(v, digits = 1) {
  return isReported(v) ? `${v.toFixed(digits)}%` : EM_DASH;
}

export function fmtRatio(v, digits = 2) {
  return isReported(v) ? `${v.toFixed(digits)}x` : EM_DASH;
}

/** Signed percentage, for gaps against plan. */
export function fmtSignedPercent(v, digits = 1) {
  if (!isReported(v)) return EM_DASH;
  const s = v > 0 ? '+' : '';
  return `${s}${v.toFixed(digits)}%`;
}

export function fmtValue(v, format, currency = 'Rp') {
  switch (format) {
    case 'currency': return fmtCurrency(v, currency);
    case 'currencyCompact': return fmtCurrencyCompact(v, currency);
    case 'percent': return fmtPercent(v);
    case 'ratio': return fmtRatio(v);
    default: return fmtNumber(v);
  }
}

/** Format by metric key, so a caller never has to know the format. */
export function fmtMetric(key, v, currency = 'Rp') {
  const m = BY_KEY[key];
  return fmtValue(v, m ? m.format : 'number', currency);
}

export function fmtDate(iso) {
  if (!iso) return EM_DASH;
  const d = new Date(iso + 'T00:00:00');
  if (Number.isNaN(d.getTime())) return EM_DASH;
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}
