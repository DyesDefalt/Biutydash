/**
 * The analysis engine.
 *
 * Takes campaign rows and an as-of date, returns findings ordered by how much
 * they deserve someone's attention this morning. Every finding carries the
 * evidence it was derived from, so the UI can always show its working and a
 * reviewer can disagree with a number rather than with a vibe.
 *
 * This is deliberately deterministic. A language model can phrase a finding
 * better than this can, but it cannot be unit tested, and a monitoring console
 * that occasionally invents a campaign problem is worse than no console. The
 * AIAdapter seam in ai-adapter.js is where prose gets better later; the facts
 * are decided here.
 */

import { isReported } from './schema.js';
import { budgetAbsorption, dailyPacing, kpiAttainment, cprPerformance, flightProgress } from './pacing.js';
import { zScore, trend, streak, Z_THRESHOLD } from './anomaly.js';
import { fmtCurrencyCompact, fmtSignedPercent, fmtNumber } from './metrics.js';

export const SEVERITY = { critical: 3, warn: 2, info: 1, good: 0 };

/**
 * Extrapolating a whole flight from a handful of days produces confident
 * nonsense: nine days into a thirty-one day flight, ordinary week-to-week
 * variation projects a huge end-of-flight variance that nobody can act on yet.
 * A projection is only reported once enough of the flight has actually run.
 */
const PROJECTION_MIN_DAYS = 5;
const PROJECTION_MIN_FRACTION = 0.25;

function finding(f) {
  return {
    severity: 'info',
    kind: 'other',
    evidence: {},
    // How each evidence figure should be rendered. Declared here rather than
    // inferred from the key name downstream, because `actual` is rupiah in one
    // finding and a count of installs in the next.
    formats: {},
    action: '',
    moneyAtRisk: 0,
    daysRunning: 0,
    ...f
  };
}

function scopeOf(row) {
  // Campaign Name is the identity. No identifier is carried here, by contract.
  return {
    campaign_name: row.campaign_name,
    platform: row.platform,
    channel: row.channel,
    campaign_group: row.campaign_group,
    metric_type: row.metric_type
  };
}

/* ---------- detectors ----------
 * Each takes (row, asOf, ctx) and returns an array of findings. Each is
 * independent, so one throwing or returning nothing cannot silence the others.
 */

function detectPacing(row) {
  const p = dailyPacing(row);
  if (!p || p.status === 'good' || p.status === 'unknown') return [];
  const over = p.gap > 0;
  const days = streak(row.daily || [], d => {
    if (!isReported(d?.spend) || !isReported(row.expected_daily_spend) || row.expected_daily_spend <= 0) return false;
    const g = ((d.spend - row.expected_daily_spend) / row.expected_daily_spend) * 100;
    return over ? g > 10 : g < -10;
  });
  return [finding({
    kind: over ? 'overpacing' : 'underpacing',
    severity: p.status === 'critical' ? 'critical' : 'warn',
    scope: scopeOf(row),
    title: `${row.campaign_name} is ${fmtSignedPercent(p.gapPct)} against daily pace`,
    why: `Yesterday spent ${fmtCurrencyCompact(p.actual)} against ${fmtCurrencyCompact(p.expected)} expected` +
         (days > 1 ? `, ${days} days running` : ''),
    evidence: { gapPct: p.gapPct, expected: p.expected, actual: p.actual, daysRunning: days },
    formats: { expected: 'currency', actual: 'currency' },
    action: over
      ? `Reduce daily budget toward ${fmtCurrencyCompact(p.expected)} or raise the plan if the spend is intended`
      : `Raise daily budget toward ${fmtCurrencyCompact(p.expected)} or check delivery limits`,
    moneyAtRisk: Math.abs(p.gap),
    daysRunning: days
  })];
}

function detectAbsorption(row, asOf) {
  const a = budgetAbsorption(row, asOf);
  if (!a || !isReported(a.variancePct) || a.progress.notStarted) return [];
  const mag = Math.abs(a.variancePct);
  if (mag <= 10) return [];
  const over = a.variancePct > 0;
  const sev = mag > 20 ? 'critical' : 'warn';
  const out = [finding({
    kind: over ? 'absorption_ahead' : 'absorption_behind',
    severity: sev,
    scope: scopeOf(row),
    title: `${row.campaign_name} has absorbed ${fmtSignedPercent(a.variancePct)} of the budget it should have by now`,
    why: `${fmtCurrencyCompact(a.spent)} of ${fmtCurrencyCompact(a.planned)} spent with ` +
         `${a.progress.elapsedDays} of ${a.progress.totalDays} days elapsed ` +
         `(${fmtCurrencyCompact(a.expectedToDate)} expected)`,
    evidence: {
      variancePct: a.variancePct, spent: a.spent, planned: a.planned,
      expectedToDate: a.expectedToDate, elapsedDays: a.progress.elapsedDays,
      totalDays: a.progress.totalDays, projectedTotal: a.projectedTotal
    },
    formats: {
      spent: 'currencyCompact', planned: 'currencyCompact',
      expectedToDate: 'currencyCompact', projectedTotal: 'currencyCompact'
    },
    action: a.requiredDailySpend != null
      ? `Set daily spend to about ${fmtCurrencyCompact(a.requiredDailySpend)} for the remaining ${a.progress.remainingDays} days to land on plan`
      : 'Review the remaining plan; the flight has no days left to correct in',
    moneyAtRisk: Math.abs(a.varianceToDate || 0),
    daysRunning: a.progress.elapsedDays
  })];

  // A projection that overshoots the plan is a separate, forward-looking
  // problem from the backward-looking variance, and it is the one that actually
  // costs money at the end of the flight.
  const enoughFlightRun = a.progress.elapsedDays >= PROJECTION_MIN_DAYS &&
                          a.progress.fraction >= PROJECTION_MIN_FRACTION;
  if (isReported(a.projectedVariance) && a.planned > 0 && enoughFlightRun) {
    const projPct = (a.projectedVariance / a.planned) * 100;
    if (Math.abs(projPct) > 15 && a.progress.remainingDays > 0) {
      out.push(finding({
        kind: projPct > 0 ? 'projected_overspend' : 'projected_underspend',
        // Confidence grows with the flight. Early on, even a large projected
        // variance is a warning to watch rather than something to act on today.
        severity: Math.abs(projPct) > 30 && a.progress.fraction >= 0.5 ? 'critical' : 'warn',
        scope: scopeOf(row),
        title: `${row.campaign_name} is on track to ${projPct > 0 ? 'overspend' : 'underspend'} by ${fmtCurrencyCompact(Math.abs(a.projectedVariance))}`,
        why: `At the current run rate of ${fmtCurrencyCompact(a.runRate)} per day, the flight ends at ` +
             `${fmtCurrencyCompact(a.projectedTotal)} against a plan of ${fmtCurrencyCompact(a.planned)}`,
        evidence: { projectedTotal: a.projectedTotal, projectedVariance: a.projectedVariance, runRate: a.runRate, projPct },
        formats: {
          projectedTotal: 'currencyCompact', projectedVariance: 'currencyCompact',
          runRate: 'currencyCompact'
        },
        action: projPct > 0
          ? `Cap daily spend at ${fmtCurrencyCompact(a.requiredDailySpend)} to stay inside the plan`
          : `Lift daily spend to ${fmtCurrencyCompact(a.requiredDailySpend)} or the budget will not be absorbed`,
        moneyAtRisk: Math.abs(a.projectedVariance),
        daysRunning: a.progress.elapsedDays
      }));
    }
  }
  return out;
}

function detectKpi(row, asOf) {
  const k = kpiAttainment(row, asOf);
  if (!k || k.status === 'good' || k.status === 'unknown') return [];
  return [finding({
    kind: 'kpi_behind',
    severity: k.status === 'critical' ? 'critical' : 'warn',
    scope: scopeOf(row),
    title: `${row.campaign_name} is ${fmtSignedPercent(k.gapPct)} against its ${row.metric_type} plan`,
    why: `${fmtNumber(k.actual)} delivered against ${fmtNumber(Math.round(k.expectedToDate))} expected by now, ` +
         `of ${fmtNumber(k.planned)} planned`,
    evidence: { gapPct: k.gapPct, actual: k.actual, expectedToDate: k.expectedToDate, planned: k.planned },
    // Counts, not money: this campaign's goal is installs, sessions or reach.
    formats: { actual: 'number', expectedToDate: 'number', planned: 'number' },
    action: `Review targeting and creative, or rebalance budget toward the campaigns beating their ${row.metric_type} plan`,
    // Shortfall valued at the target cost, which is what buying it back costs.
    moneyAtRisk: isReported(row.cpr_target) ? Math.max(0, k.expectedToDate - k.actual) * row.cpr_target : 0,
    daysRunning: flightProgress(row, asOf)?.elapsedDays || 0
  })];
}

function detectCpr(row) {
  const c = cprPerformance(row);
  if (!c || c.status === 'good' || c.status === 'unknown') return [];
  return [finding({
    kind: 'cpr_above_target',
    severity: c.status === 'critical' ? 'critical' : 'warn',
    scope: scopeOf(row),
    title: `${row.campaign_name} costs ${fmtSignedPercent(c.gapPct)} more per result than target`,
    why: `${fmtCurrencyCompact(c.actual)} actual against ${fmtCurrencyCompact(c.target)} target cost per ${row.metric_type.toLowerCase()}`,
    evidence: { gapPct: c.gapPct, actual: c.actual, target: c.target },
    formats: { actual: 'currency', target: 'currency' },
    action: 'Pause or reduce the weakest adsets, or shift budget to campaigns under their target cost',
    // The premium paid on everything bought so far.
    moneyAtRisk: isReported(row.actual_result_to_date) ? (c.actual - c.target) * row.actual_result_to_date : 0,
    daysRunning: 0
  })];
}

function detectAnomaly(row) {
  const out = [];
  const series = row.daily || [];
  for (const key of ['spend', 'result']) {
    const z = zScore(series, key);
    if (!z || Math.abs(z.z) < Z_THRESHOLD) continue;
    const up = z.z > 0;
    // A spend spike and a results collapse are both bad; a results spike is not.
    const bad = key === 'spend' ? up : !up;
    out.push(finding({
      kind: up ? 'spike' : 'collapse',
      severity: bad ? (Math.abs(z.z) > 3.5 ? 'critical' : 'warn') : 'info',
      scope: scopeOf(row),
      title: `${row.campaign_name} ${key} ${up ? 'spiked' : 'dropped sharply'} yesterday`,
      why: `${fmtNumber(z.latest)} against a ${z.n}-day norm of ${fmtNumber(Math.round(z.baseline))} ` +
           `(${z.z.toFixed(1)} standard deviations)`,
      evidence: { metric: key, z: z.z, latest: z.latest, baseline: z.baseline, n: z.n },
      formats: key === 'spend'
        ? { latest: 'currency', baseline: 'currency' }
        : { latest: 'number', baseline: 'number' },
      action: bad
        ? `Check what changed on this campaign yesterday before the pattern sets`
        : `Look at what worked here and whether it can be repeated elsewhere`,
      moneyAtRisk: key === 'spend' && up ? Math.max(0, z.latest - z.baseline) : 0,
      daysRunning: 1
    }));
  }
  return out;
}

function detectTrend(row) {
  const t = trend(row.daily || [], 'cpr', 7);
  if (!t || !isReported(t.pctPerDay)) return [];
  // Only a sustained rise in cost per result. A fall is good news and is
  // surfaced as a highlight rather than a finding.
  if (t.pctPerDay <= 3) return [];
  return [finding({
    kind: 'cpr_drifting',
    severity: t.pctPerDay > 8 ? 'warn' : 'info',
    scope: scopeOf(row),
    title: `${row.campaign_name} cost per result is drifting up`,
    why: `Rising about ${t.pctPerDay.toFixed(1)}% per day over the last ${t.n} days, ` +
         `from ${fmtCurrencyCompact(t.first)} to ${fmtCurrencyCompact(t.last)}`,
    evidence: { pctPerDay: t.pctPerDay, first: t.first, last: t.last, days: t.n },
    formats: { first: 'currency', last: 'currency' },
    action: 'Refresh creative or widen the audience before it breaches the target',
    moneyAtRisk: 0,
    daysRunning: t.n
  })];
}

const DETECTORS = [detectPacing, detectAbsorption, detectKpi, detectCpr, detectAnomaly, detectTrend];

/**
 * Rank findings. Severity dominates, because a critical is a critical whatever
 * it costs. Within a severity, money at risk decides, then how long it has been
 * true, so a three-day drift outranks a one-day wobble of the same size.
 */
export function rank(findings) {
  return findings
    .slice()
    .sort((a, b) =>
      (SEVERITY[b.severity] - SEVERITY[a.severity]) ||
      (b.moneyAtRisk - a.moneyAtRisk) ||
      (b.daysRunning - a.daysRunning) ||
      String(a.scope?.campaign_name).localeCompare(String(b.scope?.campaign_name)))
    .map((f, i) => ({ ...f, priority: i + 1, id: `${f.kind}:${f.scope?.campaign_name}:${f.evidence?.metric || ''}` }));
}

/**
 * Whether a row is live enough to judge as of a date.
 *
 * A campaign that starts in eleven days has not underspent, it has not started;
 * one that ended last week did not stop pacing, it finished. Both report zero
 * spend yesterday, and without this guard both arrive as critical underpacing,
 * which is how an alert feed teaches people to ignore it.
 */
export function isLive(row, asOf) {
  const p = flightProgress(row, asOf);
  if (!p) return true; // undateable rows are judged on their numbers alone
  return !p.notStarted && !p.finished;
}

/**
 * Analyse every row. A detector that throws is contained: the console reports
 * what it could compute rather than showing nothing because one campaign had a
 * shape nobody anticipated.
 */
export function analyse(rows, asOf) {
  const findings = [];
  const failures = [];
  const skipped = [];
  for (const row of rows || []) {
    if (!isLive(row, asOf)) {
      const p = flightProgress(row, asOf);
      skipped.push({ campaign_name: row?.campaign_name, reason: p?.notStarted ? 'not started' : 'flight finished' });
      continue;
    }
    for (const detect of DETECTORS) {
      try {
        findings.push(...detect(row, asOf));
      } catch (err) {
        failures.push({ campaign_name: row?.campaign_name, detector: detect.name, message: String(err && err.message || err) });
      }
    }
  }
  return { findings: rank(findings), failures, skipped };
}

/** Counts for the header cards. */
export function summarise(findings) {
  const by = { critical: 0, warn: 0, info: 0 };
  for (const f of findings) if (by[f.severity] !== undefined) by[f.severity]++;
  return {
    ...by,
    total: findings.length,
    moneyAtRisk: findings.reduce((a, f) => a + (f.moneyAtRisk || 0), 0)
  };
}

/**
 * The daily checklist: what to do today, highest priority first. Capped, because
 * a list of sixty actions is not a plan. Findings below the cut stay in the
 * alert feed, and the caller is told how many were held back rather than the
 * remainder disappearing silently.
 */
export function checklist(findings, limit = 12) {
  const actionable = findings.filter(f => f.action && f.severity !== 'good');
  return {
    items: actionable.slice(0, limit),
    heldBack: Math.max(0, actionable.length - limit)
  };
}

/** Campaigns worth calling out positively, so the console is not only bad news. */
export function highlights(rows, asOf, limit = 3) {
  const out = [];
  for (const row of rows || []) {
    const c = cprPerformance(row);
    const k = kpiAttainment(row, asOf);
    if (c && c.status === 'good' && isReported(c.gapPct) && c.gapPct < -10) {
      out.push({
        kind: 'cpr_under_target',
        scope: scopeOf(row),
        title: `${row.campaign_name} is ${fmtSignedPercent(c.gapPct)} against its target cost per result`,
        evidence: { gapPct: c.gapPct, actual: c.actual, target: c.target },
        formats: { actual: 'currency', target: 'currency' },
        score: -c.gapPct
      });
    } else if (k && isReported(k.gapPct) && k.gapPct > 10) {
      out.push({
        kind: 'kpi_ahead',
        scope: scopeOf(row),
        title: `${row.campaign_name} is ${fmtSignedPercent(k.gapPct)} ahead of its ${row.metric_type} plan`,
        evidence: { gapPct: k.gapPct, actual: k.actual, expectedToDate: k.expectedToDate },
        formats: { actual: 'number', expectedToDate: 'number' },
        score: k.gapPct
      });
    }
  }
  return out.sort((a, b) => b.score - a.score).slice(0, limit);
}
