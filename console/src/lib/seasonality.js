/**
 * Day-of-week seasonality.
 *
 * A booked daily budget is flat: plan divided by days. Delivery is not. Weekend
 * traffic is materially cheaper and thinner than midweek traffic in most
 * consumer markets, so a campaign that spends exactly to plan on a Tuesday and
 * dips on a Sunday is pacing perfectly — and a console that compares Sunday
 * against the flat figure reports it as underpacing, every Sunday, on every
 * campaign. That is a weekly wave of alerts that are all false and all
 * predictable, which is the fastest way to teach a team to stop reading the feed.
 *
 * The factors are fitted across the whole portfolio rather than per campaign.
 * Nine days of one campaign gives one or two observations per weekday, which
 * fits noise; the same nine days across thirty-five campaigns gives enough to
 * see the shape. Each campaign contributes its days as ratios to its own mean,
 * so a large campaign does not decide the weekday profile for everyone.
 */

import { isReported } from './schema.js';

/** Days needed per weekday before the profile is trusted at all. */
export const MIN_PER_WEEKDAY = 3;

/** Campaigns need at least a week of history to contribute a weekday ratio. */
const MIN_CAMPAIGN_DAYS = 7;

/** Factors are clamped: a fitted 0.3 on thin data would swamp the thresholds. */
const MIN_FACTOR = 0.6;
const MAX_FACTOR = 1.4;

const FLAT = Object.freeze([1, 1, 1, 1, 1, 1, 1]);

function weekday(iso) {
  const t = Date.parse(String(iso).slice(0, 10) + 'T00:00:00Z');
  return Number.isNaN(t) ? null : new Date(t).getUTCDay();
}

/**
 * Fit a weekday profile from a set of campaign rows.
 * Returns `{ factors, usable, observations }`. When it is not usable the factors
 * are all 1, so every caller degrades to the flat comparison rather than to a
 * half-fitted one.
 */
export function dowProfile(rows, key = 'spend') {
  const buckets = Array.from({ length: 7 }, () => []);

  for (const row of rows || []) {
    // Defensive: this runs before the engine's per-detector containment, so a
    // single row with a malformed series must not take the whole analysis down.
    const daily = Array.isArray(row?.daily) ? row.daily : [];
    const series = daily.filter(d => isReported(d?.[key]));
    if (series.length < MIN_CAMPAIGN_DAYS) continue;
    const mean = series.reduce((a, d) => a + d[key], 0) / series.length;
    if (!(mean > 0)) continue;
    for (const d of series) {
      const w = weekday(d.date);
      if (w == null) continue;
      buckets[w].push(d[key] / mean);
    }
  }

  const counts = buckets.map(b => b.length);
  const observations = counts.reduce((a, b) => a + b, 0);
  if (counts.some(c => c < MIN_PER_WEEKDAY)) {
    return { factors: FLAT.slice(), usable: false, observations, counts };
  }

  const raw = buckets.map(b => b.reduce((a, v) => a + v, 0) / b.length);
  // Renormalise so an average week multiplies out to 1 and the plan total is
  // preserved; otherwise the profile quietly inflates or deflates the budget.
  const mean = raw.reduce((a, b) => a + b, 0) / 7;
  const factors = raw.map(v => Math.min(MAX_FACTOR, Math.max(MIN_FACTOR, mean > 0 ? v / mean : 1)));

  return { factors, usable: true, observations, counts };
}

/** The factor for one date, or 1 when there is no usable profile. */
export function factorFor(profile, date) {
  if (!profile?.usable) return 1;
  const w = weekday(date);
  return w == null ? 1 : profile.factors[w];
}

export const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
