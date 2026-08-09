/**
 * Anomaly and trend detection over a campaign's daily series.
 *
 * Two different questions, deliberately kept apart:
 *   - is today unusual for this campaign?   -> z-score against its own history
 *   - is this campaign drifting?            -> slope over the trailing window
 *
 * A campaign is compared against its own past, never against other campaigns.
 * A brand awareness burst and an always-on lead campaign have nothing to say
 * about each other's normal.
 */

import { isReported } from './schema.js';

/** Minimum history before a z-score means anything. Below this, two noisy days
 *  produce a huge score purely because the standard deviation is tiny. */
export const MIN_HISTORY = 5;

/** |z| beyond this is reported. 2.5 is roughly the 99th percentile for normal
 *  data, which keeps the feed to things worth a human's morning. */
export const Z_THRESHOLD = 2.5;

export function mean(xs) {
  const v = xs.filter(isReported);
  if (!v.length) return null;
  return v.reduce((a, b) => a + b, 0) / v.length;
}

/** Sample standard deviation (n-1). The population form understates spread on
 *  the short windows this operates over. */
export function stdev(xs) {
  const v = xs.filter(isReported);
  if (v.length < 2) return null;
  const m = mean(v);
  const ss = v.reduce((a, b) => a + (b - m) ** 2, 0);
  return Math.sqrt(ss / (v.length - 1));
}

export function median(xs) {
  const v = xs.filter(isReported).slice().sort((a, b) => a - b);
  if (!v.length) return null;
  const mid = v.length >> 1;
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}

/**
 * How unusual the latest value is against the values before it.
 * The history excludes the point being tested, otherwise an extreme value drags
 * the mean toward itself and hides its own anomaly.
 */
export function zScore(series, key) {
  const vals = (series || []).map(d => d?.[key]).filter(isReported);
  if (vals.length < MIN_HISTORY + 1) return null;
  const latest = vals[vals.length - 1];
  const history = vals.slice(0, -1);
  const m = mean(history);
  const s = stdev(history);
  if (!isReported(m) || !isReported(s)) return null;
  // A flat history has zero spread, so any change is infinitely surprising by
  // the formula and not at all surprising in practice. Report no anomaly.
  if (s === 0) return null;
  return { z: (latest - m) / s, latest, baseline: m, spread: s, n: history.length };
}

/**
 * Least-squares slope over the window, returned per day and as a percentage of
 * the window mean so it can be compared across campaigns of different sizes.
 */
export function trend(series, key, window = 7) {
  const pts = (series || []).slice(-window)
    .map((d, i) => ({ x: i, y: d?.[key] }))
    .filter(p => isReported(p.y));
  if (pts.length < 3) return null;

  const n = pts.length;
  const sx = pts.reduce((a, p) => a + p.x, 0);
  const sy = pts.reduce((a, p) => a + p.y, 0);
  const sxy = pts.reduce((a, p) => a + p.x * p.y, 0);
  const sxx = pts.reduce((a, p) => a + p.x * p.x, 0);
  const denom = n * sxx - sx * sx;
  if (denom === 0) return null;

  const slope = (n * sxy - sx * sy) / denom;
  const avg = sy / n;
  return {
    slope,
    perDay: slope,
    pctPerDay: avg !== 0 ? (slope / Math.abs(avg)) * 100 : null,
    n,
    first: pts[0].y,
    last: pts[pts.length - 1].y
  };
}

/**
 * How many consecutive days at the end of the series satisfy a predicate.
 * This is what separates a one-day blip from a real problem, and it is the
 * difference between a useful alert feed and one people stop reading.
 */
export function streak(series, predicate) {
  let n = 0;
  for (let i = (series || []).length - 1; i >= 0; i--) {
    if (predicate(series[i], i)) n++;
    else break;
  }
  return n;
}

/** Trailing sum, for "spend over the last N days". */
export function trailingSum(series, key, days) {
  const vals = (series || []).slice(-days).map(d => d?.[key]).filter(isReported);
  if (!vals.length) return null;
  return vals.reduce((a, b) => a + b, 0);
}
