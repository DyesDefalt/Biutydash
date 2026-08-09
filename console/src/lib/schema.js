/**
 * Demo dashboard data contract v2.
 *
 * v2 is strictly additive over v1. Every v1 field keeps its name, type and
 * meaning, so a mapping Hermes has already written against v1 keeps working and
 * a v1 payload loads without a shim. Everything v2 introduces is optional, and
 * the UI degrades to the v1 experience when it is absent.
 *
 * The rule that matters most here: absent is not zero. A platform that did not
 * report a metric yields null, renders as an em dash, and produces no finding.
 * Coercing it to zero would invent an underperforming campaign.
 */

export const SCHEMA_VERSION = 2;

/** Fields a campaign row must carry. Unchanged from v1. */
export const REQUIRED_FIELDS = [
  'campaign_name', 'platform', 'channel', 'campaign_group', 'metric_type',
  'start_date', 'end_date', 'planned_budget', 'planned_kpi', 'cpr_target',
  'expected_daily_spend', 'yesterday_spend', 'yesterday_result',
  'actual_result_to_date', 'actual_spend_to_date'
];

/**
 * Optional in v2.
 *   daily        per-day series; what makes pacing, trend and anomaly real
 *                rather than a single yesterday-versus-expected comparison
 *   breakdowns   dimension slices, keyed by dimension name
 *   currency     per-row override; the payload-level currency otherwise
 */
export const OPTIONAL_FIELDS = ['daily', 'breakdowns', 'currency'];

/** Dimensions the console understands. Unknown keys are kept and rendered
 *  generically rather than dropped, so a new platform dimension is additive. */
export const KNOWN_DIMENSIONS = [
  'age', 'gender', 'region', 'placement', 'device', 'creative', 'audience'
];

/**
 * Pacing thresholds, from README.md. Within 10% is on track, beyond 20% is
 * critical. Expressed once so the UI, the engine and the tests cannot drift.
 */
export const PACING = { WARN_PCT: 10, CRITICAL_PCT: 20 };

/**
 * Data freshness.
 *
 * Ad platforms restate the recent past. Google reports clicks, impressions and
 * cost against a roughly one-hour freshness objective but conversions vary with
 * the attribution model, and invalid-traffic filtering revises clicks days after
 * the fact; TikTok's conversion figures are commonly only 90-95% complete at
 * 24-48 hours; Meta's own guidance is not to read conversion data under 48 hours
 * old. Platforms broadly stop revising after about 72 hours.
 *
 * Two consequences, and the console handles them differently.
 *
 * The past is fixed by re-fetching. `refresh_window_days` says how many trailing
 * days the pipeline re-pulls every morning, so a restated figure from three days
 * ago is corrected rather than frozen at whatever the first pull saw.
 *
 * Yesterday cannot be fixed that way — it is genuinely incomplete at read time,
 * not wrong. It stays visible and stays in the engine, because a media team
 * needs to see what happened yesterday. `settle_days` says how long each metric
 * family takes to stop moving, and everything inside that window is labelled
 * provisional wherever it is shown, so an incomplete number is never mistaken
 * for a settled one. Spend settles in about a day; results take longer.
 */
export const DEFAULT_FRESHNESS = {
  settle_days: { spend: 1, result: 3 },
  refresh_window_days: 7
};

export function freshnessOf(payload) {
  const f = payload?.data_freshness || {};
  return {
    settle_days: { ...DEFAULT_FRESHNESS.settle_days, ...(f.settle_days || {}) },
    refresh_window_days: isFiniteNumber(f.refresh_window_days)
      ? f.refresh_window_days : DEFAULT_FRESHNESS.refresh_window_days,
    last_refresh: f.last_refresh || null,
    source: payload?.data_freshness ? 'payload' : 'default'
  };
}

const DAY_MS = 86400000;

/** Whole days between two ISO dates, or null if either is unusable. */
export function daysSince(date, asOf) {
  if (!date || !asOf) return null;
  const a = Date.parse(String(date).slice(0, 10) + 'T00:00:00Z');
  const b = Date.parse(String(asOf).slice(0, 10) + 'T00:00:00Z');
  if (Number.isNaN(a) || Number.isNaN(b)) return null;
  return Math.round((b - a) / DAY_MS);
}

/**
 * When the snapshot was pulled, which is what settling time is measured from.
 *
 * `period.as_of` is the last complete day of data, not the moment of the pull —
 * a morning refresh reports through yesterday. Settling time for a given day is
 * therefore counted from the refresh, and when the payload does not say when it
 * refreshed, the console assumes the conventional next-morning pull rather than
 * silently treating the last day as if it had had no time to settle at all.
 */
export function settlingReference(freshness, asOf) {
  if (freshness?.last_refresh) return String(freshness.last_refresh).slice(0, 10);
  const d = Date.parse(String(asOf).slice(0, 10) + 'T00:00:00Z');
  if (Number.isNaN(d)) return asOf;
  return new Date(d + DAY_MS).toISOString().slice(0, 10);
}

/**
 * Whether a figure for `date` is still settling for a metric family, as of the
 * pull. A day is settled once at least `settle_days` whole days of settling have
 * passed since it.
 */
export function isProvisional(date, reference, settleDays) {
  const age = daysSince(date, reference);
  if (age == null) return false;
  return age < (isFiniteNumber(settleDays) ? settleDays : 0);
}

/** Campaign ID must never reach the UI. Campaign Name is the identity. */
export const FORBIDDEN_FIELDS = ['campaign_id', 'campaignId', 'id'];

function isFiniteNumber(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

/** A metric value is usable when it is a real number. null, undefined and NaN
 *  all mean "not reported" and must not become zero. */
export function isReported(v) {
  return isFiniteNumber(v);
}

/**
 * Validate a payload. Returns {ok, errors[], warnings[]}. Errors mean the
 * console cannot trust the data; warnings mean a feature will be unavailable.
 * Never throws, so a malformed fixture shows a readable message rather than a
 * blank screen.
 */
export function validatePayload(payload) {
  const errors = [];
  const warnings = [];

  if (!payload || typeof payload !== 'object') {
    return { ok: false, errors: ['Payload is not an object.'], warnings };
  }
  if (payload.is_demo_data !== true) {
    errors.push('is_demo_data must be true in this project. Real data is Hermes-owned.');
  }
  if (!Array.isArray(payload.kpi_targets)) {
    return { ok: false, errors: ['kpi_targets must be an array.'], warnings };
  }
  if (payload.period) {
    for (const k of ['start', 'end', 'as_of']) {
      if (!payload.period[k]) warnings.push(`period.${k} is missing; pacing falls back to row dates.`);
    }
  } else {
    warnings.push('period is missing; expected-to-date is derived per row.');
  }

  payload.kpi_targets.forEach((row, i) => {
    const at = `kpi_targets[${i}]`;
    for (const f of REQUIRED_FIELDS) {
      if (!(f in row)) errors.push(`${at} is missing required field ${f}.`);
    }
    for (const f of FORBIDDEN_FIELDS) {
      if (f in row) errors.push(`${at} carries ${f}. Campaign ID must never enter the UI layer.`);
    }
    if (row.daily && !Array.isArray(row.daily)) {
      errors.push(`${at}.daily must be an array when present.`);
    }
    if (row.breakdowns && typeof row.breakdowns !== 'object') {
      errors.push(`${at}.breakdowns must be an object when present.`);
    }
    // A zero planned budget would make every pacing percentage infinite.
    if (isReported(row.planned_budget) && row.planned_budget <= 0) {
      warnings.push(`${at} has a non-positive planned_budget; pacing is unavailable for it.`);
    }
  });

  if (!payload.kpi_targets.some(r => Array.isArray(r.daily) && r.daily.length)) {
    warnings.push('No row carries a daily series; trend and anomaly detection are unavailable.');
  }

  if (!payload.data_freshness) {
    warnings.push('data_freshness is missing; the console assumes spend settles in 1 day and ' +
                  'results in 3, and that the pipeline re-fetches the last 7 days each morning.');
  } else if (payload.data_freshness.refresh_window_days != null &&
             payload.data_freshness.refresh_window_days <
               Math.max(...Object.values(payload.data_freshness.settle_days || DEFAULT_FRESHNESS.settle_days))) {
    errors.push('data_freshness.refresh_window_days is shorter than the longest settle window, ' +
                'so restated figures would never be corrected.');
  }

  return { ok: errors.length === 0, errors, warnings };
}

/** Dimensions actually present across the payload, in KNOWN_DIMENSIONS order
 *  with any unknown ones appended, so the UI offers only what exists. */
export function availableDimensions(rows) {
  const seen = new Set();
  for (const r of rows || []) {
    for (const k of Object.keys(r.breakdowns || {})) seen.add(k);
  }
  const known = KNOWN_DIMENSIONS.filter(d => seen.has(d));
  const extra = [...seen].filter(d => !KNOWN_DIMENSIONS.includes(d)).sort();
  return known.concat(extra);
}
