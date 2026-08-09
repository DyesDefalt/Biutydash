/**
 * Budget absorption and pacing.
 *
 * Everything here is a pure function of a campaign row and an as-of date, so it
 * can be unit tested against hand-computed numbers and reused by both the table
 * and the engine without them ever disagreeing.
 *
 * The distinction that matters throughout: a *flight* has a fixed budget over a
 * fixed window, so "expected to date" is a share of the plan, not yesterday's
 * number multiplied by something. A campaign can be perfectly on pace yesterday
 * and still be badly behind for the flight.
 */

import { PACING, isReported } from './schema.js';

const DAY = 86400000;

function asDate(iso) {
  if (!iso) return null;
  const d = new Date(String(iso).slice(0, 10) + 'T00:00:00Z');
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Whole days from a to b, inclusive of both ends. */
export function inclusiveDays(a, b) {
  const da = asDate(a), db = asDate(b);
  if (!da || !db) return null;
  return Math.floor((db - da) / DAY) + 1;
}

/**
 * Where a campaign is in its flight as of a date.
 * elapsed is clamped into [0, total]: a campaign that has not started has not
 * spent anything yet, and one past its end date cannot be more than complete.
 */
export function flightProgress(row, asOf) {
  const total = inclusiveDays(row.start_date, row.end_date);
  if (!total || total <= 0) return null;
  const raw = inclusiveDays(row.start_date, asOf);
  if (raw == null) return null;
  const elapsed = Math.max(0, Math.min(total, raw));
  return {
    totalDays: total,
    elapsedDays: elapsed,
    remainingDays: Math.max(0, total - elapsed),
    fraction: elapsed / total,
    notStarted: raw < 1,
    finished: raw >= total
  };
}

/**
 * Budget absorption: how much of the plan has been spent, against how much
 * should have been by now, plus where the current run rate lands at the end.
 *
 * projectedTotal uses the observed daily rate over elapsed days rather than
 * yesterday alone, because a single day is far too noisy to extrapolate a whole
 * flight from.
 */
export function budgetAbsorption(row, asOf) {
  const p = flightProgress(row, asOf);
  if (!p) return null;
  const planned = row.planned_budget;
  const spent = row.actual_spend_to_date;
  if (!isReported(planned) || planned <= 0) return null;

  const expectedToDate = planned * p.fraction;
  const absorbedPct = isReported(spent) ? (spent / planned) * 100 : null;
  const expectedPct = p.fraction * 100;

  let runRate = null, projectedTotal = null, projectedVariance = null;
  if (isReported(spent) && p.elapsedDays > 0) {
    runRate = spent / p.elapsedDays;
    projectedTotal = runRate * p.totalDays;
    projectedVariance = projectedTotal - planned;
  }

  return {
    planned,
    spent: isReported(spent) ? spent : null,
    expectedToDate,
    absorbedPct,
    expectedPct,
    // Positive means ahead of plan (spending faster than the flight implies).
    varianceToDate: isReported(spent) ? spent - expectedToDate : null,
    variancePct: isReported(spent) && expectedToDate > 0
      ? ((spent - expectedToDate) / expectedToDate) * 100 : null,
    runRate,
    projectedTotal,
    projectedVariance,
    remainingBudget: isReported(spent) ? planned - spent : null,
    remainingDays: p.remainingDays,
    // What the daily budget would have to become to land exactly on plan.
    requiredDailySpend: isReported(spent) && p.remainingDays > 0
      ? Math.max(0, (planned - spent) / p.remainingDays) : null,
    progress: p
  };
}

/**
 * Yesterday against the expected daily figure.
 *
 * Signed: positive is overspending, negative is underspending. The caller needs
 * the direction, not just the magnitude, because the two demand opposite actions.
 *
 * `dowFactor` seasonally adjusts the expectation. A booked daily budget is flat,
 * delivery is not, and comparing a Sunday against a flat figure marks the whole
 * portfolio as underpacing every Sunday. Both figures are returned — the booked
 * one and the one actually used — because a media team needs to see the number
 * they agreed as well as the number they are being judged against.
 */
export function dailyPacing(row, dowFactor = 1) {
  const booked = row.expected_daily_spend;
  const actual = row.yesterday_spend;
  if (!isReported(booked) || booked <= 0 || !isReported(actual)) return null;
  const f = isReported(dowFactor) && dowFactor > 0 ? dowFactor : 1;
  const expected = booked * f;
  const gap = actual - expected;
  const gapPct = (gap / expected) * 100;
  return { booked, expected, dowFactor: f, seasonal: f !== 1, actual, gap, gapPct, ...classify(gapPct) };
}

/**
 * Map a signed percentage gap to a status. Thresholds come from README.md via
 * schema.js so the UI, engine and tests share one definition.
 */
export function classify(gapPct) {
  if (!isReported(gapPct)) return { status: 'unknown', label: 'No data' };
  const mag = Math.abs(gapPct);
  const over = gapPct > 0;
  if (mag > PACING.CRITICAL_PCT) {
    return { status: 'critical', label: over ? 'Overpacing critical' : 'Underpacing critical' };
  }
  if (mag > PACING.WARN_PCT) {
    return { status: 'warn', label: over ? 'Overpacing warning' : 'Underpacing warning' };
  }
  return { status: 'good', label: 'On track' };
}

/**
 * KPI attainment against the share of the plan that should be delivered by now.
 * Under-delivery is the negative direction here, which is the opposite sign
 * convention to spend, so it is computed explicitly rather than reused.
 */
export function kpiAttainment(row, asOf) {
  const p = flightProgress(row, asOf);
  if (!p) return null;
  const planned = row.planned_kpi;
  const actual = row.actual_result_to_date;
  if (!isReported(planned) || planned <= 0) return null;

  const expectedToDate = planned * p.fraction;
  if (!isReported(actual)) {
    return { planned, actual: null, expectedToDate, attainmentPct: null, gapPct: null, status: 'unknown', label: 'No data' };
  }
  const gapPct = expectedToDate > 0 ? ((actual - expectedToDate) / expectedToDate) * 100 : null;
  // Delivering more results than planned is not a problem, so only shortfall
  // escalates. Overdelivery is surfaced elsewhere as a highlight.
  const status = gapPct == null ? 'unknown'
    : gapPct >= -PACING.WARN_PCT ? 'good'
    : gapPct >= -PACING.CRITICAL_PCT ? 'warn' : 'critical';
  return {
    planned,
    actual,
    expectedToDate,
    attainmentPct: (actual / planned) * 100,
    gapPct,
    status,
    label: status === 'good' ? 'On track'
      : status === 'warn' ? 'Behind plan' : 'Critically behind'
  };
}

/**
 * Cost per result against target. Higher than target is bad, which inverts the
 * sign convention again, so the status is derived from the signed gap directly.
 */
export function cprPerformance(row) {
  const target = row.cpr_target;
  const spend = row.actual_spend_to_date;
  const results = row.actual_result_to_date;
  if (!isReported(target) || target <= 0) return null;
  if (!isReported(spend) || !isReported(results) || results <= 0) {
    return { target, actual: null, gapPct: null, status: 'unknown', label: 'No data' };
  }
  const actual = spend / results;
  const gapPct = ((actual - target) / target) * 100;
  const status = gapPct <= PACING.WARN_PCT ? 'good'
    : gapPct <= PACING.CRITICAL_PCT ? 'warn' : 'critical';
  return {
    target,
    actual,
    gapPct,
    status,
    label: status === 'good' ? 'At or under target'
      : status === 'warn' ? 'Above target' : 'Critically above target'
  };
}

/**
 * Where the flight lands, as a range rather than a point.
 *
 * A single projected total reads as a forecast when it is really one draw from a
 * noisy process: nine days into a thirty-one day flight, ordinary week-to-week
 * variation moves the end-of-flight number by millions. The range is the honest
 * version, and it is what stops someone re-planning a budget off a number that
 * was never that precise.
 *
 * Two refinements over a flat run rate:
 *   - day-of-week weighting, because weekends do not spend like Tuesdays. It is
 *     only applied with at least two of each weekday observed; below that the
 *     factors are fitted to single days and are worse than no adjustment.
 *   - a band from the observed day-to-day spread, widened by the square root of
 *     the remaining days, since independent daily variation partly cancels
 *     rather than accumulating in a straight line.
 */
const DOW_MIN_OBSERVATIONS = 2;
const BAND_Z = 1.28; // ~80% interval; a wider one is not credible on 9 days

export function projectionRange(row, asOf, profile = null) {
  const a = budgetAbsorption(row, asOf);
  if (!a || !isReported(a.spent) || !a.progress || a.progress.elapsedDays <= 0) return null;

  const series = (row.daily || []).filter(d => isReported(d?.spend));
  const remaining = a.progress.remainingDays;
  if (!series.length || remaining <= 0) {
    return { expected: a.projectedTotal, low: a.projectedTotal, high: a.projectedTotal,
             dowWeighted: false, remainingDays: remaining, spread: null };
  }

  const spends = series.map(d => d.spend);
  const flatRate = spends.reduce((x, y) => x + y, 0) / spends.length;

  // Day-of-week factors from the campaign's own history.
  const byDow = new Map();
  for (const d of series) {
    const dow = new Date(String(d.date).slice(0, 10) + 'T00:00:00Z').getUTCDay();
    if (!byDow.has(dow)) byDow.set(dow, []);
    byDow.get(dow).push(d.spend);
  }
  const own = [...byDow.values()].filter(v => v.length >= DOW_MIN_OBSERVATIONS).length >= 5;
  // The campaign's own weekday shape when it has enough history; otherwise the
  // portfolio profile, which is fitted across every campaign and is the only
  // thing with enough observations early in a flight.
  const factor = (dow) => {
    if (own) {
      const v = byDow.get(dow);
      if (v && v.length && flatRate !== 0) {
        return (v.reduce((x, y) => x + y, 0) / v.length) / flatRate;
      }
    }
    if (profile?.usable) return profile.factors[dow];
    return 1;
  };
  const enough = own || Boolean(profile?.usable);

  // Walk the remaining days forward from the last observed date.
  const lastDate = asDate(series[series.length - 1].date) || asDate(asOf);
  let forecast = 0;
  for (let i = 1; i <= remaining; i++) {
    const d = new Date(lastDate.getTime() + i * DAY);
    forecast += flatRate * factor(d.getUTCDay());
  }

  const m = spends.reduce((x, y) => x + y, 0) / spends.length;
  const sd = spends.length > 1
    ? Math.sqrt(spends.reduce((x, y) => x + (y - m) ** 2, 0) / (spends.length - 1))
    : 0;
  const band = BAND_Z * sd * Math.sqrt(remaining);

  return {
    expected: a.spent + forecast,
    low: a.spent + Math.max(0, forecast - band),
    high: a.spent + forecast + band,
    dowWeighted: enough,
    dowSource: own ? 'campaign' : (profile?.usable ? 'portfolio' : 'none'),
    remainingDays: remaining,
    spread: sd,
    planned: a.planned
  };
}

/** Worst of a set of statuses, for rolling a row up to one pill. */
const RANK = { unknown: 0, good: 1, warn: 2, critical: 3 };
export function worstStatus(...statuses) {
  let worst = 'unknown';
  for (const s of statuses) {
    if (s && RANK[s] > RANK[worst]) worst = s;
  }
  return worst;
}
