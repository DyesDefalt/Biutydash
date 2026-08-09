/**
 * The bridge between the payload and the views.
 *
 * Views ask questions like "what does this campaign look like today" and "what
 * did the last seven days do"; this module answers them once, so no two screens
 * can compute the same number differently. Nothing here formats anything — that
 * belongs to the components — and nothing here invents a value: an absent metric
 * stays null the whole way through.
 */

import { isReported } from './schema.js';
import { aggregate } from './metrics.js';
import { budgetAbsorption, dailyPacing, kpiAttainment, cprPerformance, worstStatus, flightProgress } from './pacing.js';
import { dowProfile, factorFor } from './seasonality.js';

const DAY = 86400000;

/** Date-range presets. `days` is a trailing window over the daily series;
 *  null means the whole flight to date. */
export const RANGES = [
  { key: 'flight', label: 'Flight to date', days: null },
  { key: 'd7', label: 'Last 7 days', days: 7 },
  { key: 'd3', label: 'Last 3 days', days: 3 },
  { key: 'd1', label: 'Yesterday only', days: 1 }
];

export function rangeByKey(key) {
  return RANGES.find(r => r.key === key) || RANGES[0];
}

function shiftIso(iso, days) {
  const d = new Date(String(iso).slice(0, 10) + 'T00:00:00Z');
  if (Number.isNaN(d.getTime())) return null;
  return new Date(d.getTime() + days * DAY).toISOString().slice(0, 10);
}

/**
 * The daily entries a range selects. The window is anchored on the as-of date
 * rather than on the last row present, so a campaign that stopped reporting
 * three days ago shows a short window instead of quietly borrowing older days
 * and looking healthy.
 */
export function windowDaily(row, rangeKey, asOf) {
  const series = Array.isArray(row.daily) ? row.daily : [];
  const r = rangeByKey(rangeKey);
  if (!r.days || !asOf) return series;
  const from = shiftIso(asOf, -(r.days - 1));
  if (!from) return series;
  return series.filter(d => d?.date && d.date >= from && d.date <= asOf);
}

function rowStatus(progress, pacing, kpi, cpr) {
  if (progress?.notStarted) return 'unknown';
  const s = [kpi ? kpi.status : 'unknown', cpr ? cpr.status : 'unknown'];
  if (!progress?.finished) s.push(pacing ? pacing.status : 'unknown');
  return worstStatus(...s);
}

/** Everything a view needs about one campaign, computed once.
 *  `profile` is the portfolio weekday profile; the tables and the engine must
 *  use the same one or a row's pill and its finding will disagree. */
export function deriveRow(row, asOf, profile = null) {
  const absorption = budgetAbsorption(row, asOf);
  const series = Array.isArray(row.daily) ? row.daily : [];
  const judgedDate = series.length ? series[series.length - 1]?.date : asOf;
  const pacing = dailyPacing(row, factorFor(profile, judgedDate));
  const kpi = kpiAttainment(row, asOf);
  const cpr = cprPerformance(row);
  const progress = flightProgress(row, asOf);

  const actualCpr = isReported(row.actual_spend_to_date) &&
                    isReported(row.actual_result_to_date) && row.actual_result_to_date > 0
    ? row.actual_spend_to_date / row.actual_result_to_date
    : null;

  return {
    ...row,
    _key: row.campaign_name,
    absorption,
    pacing,
    kpi,
    cpr,
    progress,
    actualCpr,
    spendGap: pacing ? pacing.gap : null,
    spendGapPct: pacing ? pacing.gapPct : null,
    expectedDailyAdjusted: pacing ? pacing.expected : null,
    pacingStatus: pacing ? pacing.status : 'unknown',
    kpiStatus: kpi ? kpi.status : 'unknown',
    cprStatus: cpr ? cpr.status : 'unknown',
    expectedKpiToDate: kpi ? kpi.expectedToDate : null,
    absorbedPct: absorption ? absorption.absorbedPct : null,
    expectedPct: absorption ? absorption.expectedPct : null,
    // One pill for the row. Absorption is folded in through its own variance
    // rather than through absorbedPct, which is low early in every flight.
    //
    // A campaign outside its flight window is judged on what still applies. One
    // that has not started has nothing to say yet; a finished one can still be
    // read for delivery and cost, but not for today's pace, which is zero by
    // definition and would paint every completed campaign critical.
    status: rowStatus(progress, pacing, kpi, cpr),
    lifecycle: !progress ? 'unknown'
      : progress.notStarted ? 'not started'
      : progress.finished ? 'finished' : 'running'
  };
}

export function deriveAll(rows, asOf) {
  const profile = dowProfile(rows);
  const out = (rows || []).map(r => deriveRow(r, asOf, profile));
  out.profile = profile;
  return out;
}

/* ---------- filtering ---------- */

export const FILTER_DEFAULTS = {
  range: 'flight',
  platform: 'all',
  channel: 'all',
  group: 'all',
  goal: 'all',
  pacing: 'all',
  dim: 'age'
};

export const PACING_OPTIONS = [
  { value: 'all', label: 'Any pacing status' },
  { value: 'good', label: 'On track' },
  { value: 'warn', label: 'Warning' },
  { value: 'critical', label: 'Critical' },
  { value: 'unknown', label: 'No pacing data' }
];

export function applyFilters(rows, f) {
  return rows.filter(r =>
    (f.platform === 'all' || r.platform === f.platform) &&
    (f.channel === 'all' || r.channel === f.channel) &&
    (f.group === 'all' || r.campaign_group === f.group) &&
    (f.goal === 'all' || r.metric_type === f.goal) &&
    (f.pacing === 'all' || r.pacingStatus === f.pacing)
  );
}

/** Distinct values for a field, sorted, for a select. */
export function optionsFor(rows, field) {
  return [...new Set((rows || []).map(r => r[field]).filter(Boolean))].sort();
}

/* ---------- aggregation ---------- */

/** Group rows by a field, preserving a stable alphabetical order. */
export function groupBy(rows, field) {
  const map = new Map();
  for (const r of rows) {
    const k = r[field] ?? 'Unspecified';
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(r);
  }
  return [...map.entries()].sort((a, b) => String(a[0]).localeCompare(String(b[0])));
}

/**
 * Portfolio totals over a set of derived rows. Plan figures are summed;
 * cost per result is recomputed from the two sums, never averaged across rows.
 */
export function totals(rows) {
  const sum = (key) => {
    let t = 0, seen = 0;
    for (const r of rows) if (isReported(r[key])) { t += r[key]; seen++; }
    return seen ? t : null;
  };
  const plannedBudget = sum('planned_budget');
  const spend = sum('actual_spend_to_date');
  const plannedKpi = sum('planned_kpi');
  const results = sum('actual_result_to_date');
  const expectedToDate = rows.reduce(
    (a, r) => a + (r.absorption?.expectedToDate || 0), 0);
  const expectedKpi = rows.reduce(
    (a, r) => a + (r.kpi?.expectedToDate || 0), 0);

  return {
    campaigns: rows.length,
    plannedBudget,
    spend,
    plannedKpi,
    results,
    expectedSpendToDate: expectedToDate > 0 ? expectedToDate : null,
    expectedKpiToDate: expectedKpi > 0 ? expectedKpi : null,
    absorbedPct: isReported(spend) && isReported(plannedBudget) && plannedBudget > 0
      ? (spend / plannedBudget) * 100 : null,
    expectedPct: isReported(plannedBudget) && plannedBudget > 0 && expectedToDate > 0
      ? (expectedToDate / plannedBudget) * 100 : null,
    cpr: isReported(spend) && isReported(results) && results > 0 ? spend / results : null,
    yesterdaySpend: sum('yesterday_spend'),
    expectedDailySpend: sum('expected_daily_spend'),
    yesterdayResult: sum('yesterday_result')
  };
}

/** Metric totals over daily entries, using the registry's aggregation rules. */
export function windowMetrics(entries, keys) {
  const out = {};
  for (const k of keys) out[k] = aggregate(entries, k);
  return out;
}

/**
 * The portfolio's daily series: one entry per date, summed across campaigns.
 * Ratios are recomputed per day from that day's sums.
 */
export function portfolioDaily(rows, rangeKey, asOf) {
  const byDate = new Map();
  for (const r of rows) {
    for (const d of windowDaily(r, rangeKey, asOf)) {
      if (!d?.date) continue;
      if (!byDate.has(d.date)) byDate.set(d.date, []);
      byDate.get(d.date).push(d);
    }
  }
  return [...byDate.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([date, entries]) => ({
      date,
      spend: aggregate(entries, 'spend'),
      result: aggregate(entries, 'result'),
      impressions: aggregate(entries, 'impressions'),
      clicks: aggregate(entries, 'clicks'),
      cpr: aggregate(entries, 'cpr'),
      ctr: aggregate(entries, 'ctr')
    }));
}

/**
 * Collapse one breakdown dimension across many campaigns.
 * Breakdowns are reported for the flight to date, so they are deliberately not
 * filtered by the date range; the view says so rather than implying otherwise.
 */
export function breakdownTotals(rows, dimension) {
  const byDim = new Map();
  for (const r of rows) {
    const list = r.breakdowns?.[dimension];
    if (!Array.isArray(list)) continue;
    for (const seg of list) {
      const k = seg?.dimension;
      if (!k) continue;
      if (!byDim.has(k)) byDim.set(k, []);
      byDim.get(k).push(seg);
    }
  }
  const rowsOut = [...byDim.entries()].map(([dimensionName, entries]) => ({
    _key: dimensionName,
    dimension: dimensionName,
    spend: aggregate(entries, 'spend'),
    result: aggregate(entries, 'result'),
    impressions: aggregate(entries, 'impressions'),
    clicks: aggregate(entries, 'clicks'),
    ctr: aggregate(entries, 'ctr'),
    cpc: aggregate(entries, 'cpc'),
    cpm: aggregate(entries, 'cpm'),
    cpr: aggregate(entries, 'cpr'),
    campaigns: entries.length
  }));
  const spendTotal = rowsOut.reduce((a, r) => a + (r.spend || 0), 0);
  for (const r of rowsOut) {
    r.share = spendTotal > 0 && isReported(r.spend) ? (r.spend / spendTotal) * 100 : null;
  }
  // Age reads as an ordinal range, so it is ordered by its label; everything
  // else is ordered by spend, which is what the eye is looking for.
  const ordinal = dimension === 'age';
  return rowsOut.sort((a, b) => ordinal
    ? String(a.dimension).localeCompare(String(b.dimension), undefined, { numeric: true })
    : (b.spend || 0) - (a.spend || 0));
}
