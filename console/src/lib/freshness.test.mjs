/**
 * Data freshness, seasonality and root cause.
 *
 * These three were added after checking what practitioners and the platform
 * docs actually say about reading ad data daily. Each test states the real-world
 * behaviour it is protecting, because the failure mode in all three cases is a
 * console that looks fine on synthetic data and misleads on real data.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_FRESHNESS, freshnessOf, settlingReference, isProvisional, daysSince, validatePayload
} from './schema.js';
import { dowProfile, factorFor, MIN_PER_WEEKDAY } from './seasonality.js';
import { dailyPacing, projectionRange } from './pacing.js';
import { analyse, provisionalState, unsettledWindow } from './engine.js';
import { overrunByDimension, bestDimension, explain, MIN_EXPLANATORY_SHARE } from './attribution.js';

/* ---------- freshness ---------- */

test('settling time is measured from the pull, not from the last day of data', () => {
  // as_of is the last complete day; the pull happens the next morning. Counting
  // from as_of would say yesterday has had zero settling time and mark every
  // figure in the console provisional, which conveys nothing.
  const f = freshnessOf({ data_freshness: { settle_days: { spend: 1, result: 3 },
                                            refresh_window_days: 7,
                                            last_refresh: '2026-08-10T06:30:00+07:00' } });
  assert.equal(settlingReference(f, '2026-08-09'), '2026-08-10');
  assert.equal(isProvisional('2026-08-09', '2026-08-10', 1), false, 'spend settles in a day');
  assert.equal(isProvisional('2026-08-09', '2026-08-10', 3), true, 'results take longer');
  assert.equal(isProvisional('2026-08-07', '2026-08-10', 3), false, 'three days on, results are settled');
});

test('with no stated refresh time the console assumes the next-morning pull', () => {
  const f = freshnessOf({});
  assert.equal(f.source, 'default');
  assert.equal(settlingReference(f, '2026-08-09'), '2026-08-10');
  assert.deepEqual(f.settle_days, DEFAULT_FRESHNESS.settle_days);
});

test('a refresh window shorter than the settle window is an error, not a warning', () => {
  // If the pipeline re-pulls fewer days than a metric takes to settle, a
  // restated figure is never corrected and the console is permanently wrong
  // about the past. That is worse than missing metadata.
  const payload = {
    is_demo_data: true,
    kpi_targets: [],
    data_freshness: { settle_days: { spend: 1, result: 7 }, refresh_window_days: 3 }
  };
  const v = validatePayload(payload);
  assert.equal(v.ok, false);
  assert.match(v.errors.join(' '), /refresh_window_days is shorter/);
});

test('the provisional flag marks the latest day only, not every to-date figure', () => {
  const row = { campaign_name: 'X', daily: [{ date: '2026-08-09', spend: 10, result: 2 }] };
  const f = freshnessOf({ data_freshness: { settle_days: { spend: 1, result: 3 },
                                            refresh_window_days: 7,
                                            last_refresh: '2026-08-10T06:00:00+07:00' } });
  const p = provisionalState(row, '2026-08-09', f);
  assert.equal(p.spend, false);
  assert.equal(p.result, true);
});

test('the unsettled window is reported for the notice, in whole days', () => {
  const f = freshnessOf({ data_freshness: { settle_days: { spend: 1, result: 3 },
                                            refresh_window_days: 7,
                                            last_refresh: '2026-08-10T06:00:00+07:00' } });
  const u = unsettledWindow('2026-08-09', f);
  assert.equal(daysSince('2026-08-09', u.reference), 1);
  assert.equal(u.spendDays, 0, 'spend has finished settling by the pull');
  assert.equal(u.resultDays, 2, 'results have two days left to move');
  assert.equal(u.refreshWindowDays, 7);
});

/* ---------- seasonality ---------- */

function weekRows(n, factors) {
  // Three clean weeks per campaign so every weekday clears MIN_PER_WEEKDAY.
  return Array.from({ length: n }, (_, c) => ({
    campaign_name: `C${c}`,
    daily: Array.from({ length: 21 }, (_, i) => {
      const date = new Date(Date.UTC(2026, 6, 5 + i)).toISOString().slice(0, 10);
      const dow = new Date(date + 'T00:00:00Z').getUTCDay();
      return { date, spend: 1_000_000 * (c + 1) * factors[dow] };
    })
  }));
}

test('the weekday profile recovers the shape it was generated from', () => {
  const truth = [0.8, 1.05, 1.1, 1.1, 1.05, 1.05, 0.85];
  const p = dowProfile(weekRows(4, truth));
  assert.equal(p.usable, true);
  const mean = truth.reduce((a, b) => a + b, 0) / 7;
  truth.forEach((t, dow) => {
    assert.ok(Math.abs(p.factors[dow] - t / mean) < 0.02,
      `weekday ${dow}: fitted ${p.factors[dow].toFixed(3)} vs ${(t / mean).toFixed(3)}`);
  });
});

test('a big campaign does not decide the weekday shape for everyone', () => {
  // Contributions are ratios to each campaign's own mean, so a campaign a
  // hundred times larger carries the same weight per day as a small one.
  const truth = [0.8, 1.05, 1.1, 1.1, 1.05, 1.05, 0.85];
  const small = weekRows(1, truth);
  const huge = weekRows(1, truth).map(r => ({
    ...r, campaign_name: 'HUGE', daily: r.daily.map(d => ({ ...d, spend: d.spend * 100 }))
  }));
  const a = dowProfile([...small, ...huge]);
  const b = dowProfile(weekRows(2, truth));
  a.factors.forEach((f, i) => assert.ok(Math.abs(f - b.factors[i]) < 1e-9));
});

test('thin history yields a flat profile rather than a half-fitted one', () => {
  const p = dowProfile([{ campaign_name: 'A', daily: [
    { date: '2026-08-01', spend: 10 }, { date: '2026-08-02', spend: 20 }
  ] }]);
  assert.equal(p.usable, false);
  assert.deepEqual(p.factors, [1, 1, 1, 1, 1, 1, 1]);
  assert.equal(factorFor(p, '2026-08-02'), 1);
  assert.ok(MIN_PER_WEEKDAY >= 3);
});

test('a weekend dip on plan is on track once the weekday factor is applied', () => {
  // This is the whole point: without the adjustment the entire portfolio reads
  // as critically underpacing every Sunday, on the same day, every week.
  const row = { expected_daily_spend: 1_000_000, yesterday_spend: 780_000 };
  assert.equal(dailyPacing(row).status, 'critical',
    'a flat comparison calls a 22% weekend dip critical');
  const seasonal = dailyPacing(row, 0.78);
  assert.equal(seasonal.status, 'good');
  assert.equal(seasonal.booked, 1_000_000, 'the booked figure is still reported');
  assert.ok(Math.abs(seasonal.expected - 780_000) < 1);
});

test('a real overspend is still caught with the factor applied', () => {
  const row = { expected_daily_spend: 1_000_000, yesterday_spend: 1_400_000 };
  assert.equal(dailyPacing(row, 0.83).status, 'critical');
});

/* ---------- projection range ---------- */

test('the projection is a range, and a noisier campaign gets a wider one', () => {
  const mk = (spends) => ({
    start_date: '2026-08-01', end_date: '2026-08-31',
    planned_budget: 31_000_000, expected_daily_spend: 1_000_000,
    actual_spend_to_date: spends.reduce((a, b) => a + b, 0),
    daily: spends.map((spend, i) => ({
      date: new Date(Date.UTC(2026, 7, 1 + i)).toISOString().slice(0, 10), spend
    }))
  });
  const steady = mk(Array.from({ length: 10 }, () => 1_000_000));
  const noisy = mk([600_000, 1_400_000, 700_000, 1_300_000, 900_000,
                    1_500_000, 500_000, 1_200_000, 800_000, 1_100_000]);

  const a = projectionRange(steady, '2026-08-10');
  const b = projectionRange(noisy, '2026-08-10');
  assert.ok(a.high - a.low < b.high - b.low, 'noise widens the band');
  assert.ok(a.low <= a.expected && a.expected <= a.high);
});

test('a projection uses the portfolio weekday profile when the campaign is too young', () => {
  const row = {
    start_date: '2026-08-01', end_date: '2026-08-31',
    planned_budget: 31_000_000, expected_daily_spend: 1_000_000,
    actual_spend_to_date: 6_000_000,
    daily: Array.from({ length: 6 }, (_, i) => ({
      date: new Date(Date.UTC(2026, 7, 1 + i)).toISOString().slice(0, 10), spend: 1_000_000
    }))
  };
  const flat = projectionRange(row, '2026-08-06');
  assert.equal(flat.dowSource, 'none');
  const profile = dowProfile(weekRows(3, [0.8, 1.05, 1.1, 1.1, 1.05, 1.05, 0.85]));
  const weighted = projectionRange(row, '2026-08-06', profile);
  assert.equal(weighted.dowSource, 'portfolio');
  assert.equal(weighted.dowWeighted, true);
});

/* ---------- root cause ---------- */

test('segment contributions sum exactly to the campaign overrun', () => {
  // The decomposition is arithmetic, not a heuristic. If it stops being exact,
  // the shares shown next to a finding stop meaning anything.
  const row = {
    cpr_target: 1000,
    breakdowns: { placement: [
      { dimension: 'Feed',    spend: 5_000_000, result: 5_000 },
      { dimension: 'Stories', spend: 3_000_000, result: 2_000 },
      { dimension: 'Reels',   spend: 2_000_000, result: 2_500 }
    ] }
  };
  const a = overrunByDimension(row, 'placement');
  const summed = a.segments.reduce((x, s) => x + s.contribution, 0);
  assert.ok(Math.abs(summed - a.overrun) < 1e-6);
  assert.equal(a.segments[0].dimension, 'Stories', 'the worst contributor leads');
  assert.ok(Math.abs(a.segments[0].contribution - 1_000_000) < 1e-6);
});

test('a tiny segment far over target does not outrank a large one slightly over', () => {
  // Volume times premium, not premium alone. Otherwise the console sends someone
  // to fix a placement holding two percent of the budget.
  const row = {
    cpr_target: 1000,
    breakdowns: { device: [
      { dimension: 'Android', spend: 9_000_000, result: 8_000 },   // +1.0M
      { dimension: 'Desktop', spend:   300_000, result:   100 }    // +0.2M, 3x target
    ] }
  };
  const a = overrunByDimension(row, 'device');
  assert.equal(a.segments[0].dimension, 'Android');
  assert.ok(a.segments[1].premium > a.segments[0].premium, 'Desktop is worse per result');
  assert.ok(a.segments[0].contribution > a.segments[1].contribution, 'Android still costs more');
});

test('no explanation is offered when no segment carries enough of the overrun', () => {
  const row = {
    campaign_name: 'Evenly bad',
    cpr_target: 1000,
    breakdowns: { age: Array.from({ length: 6 }, (_, i) => ({
      dimension: `band${i}`, spend: 1_200_000, result: 1_000
    })) }
  };
  assert.equal(explain(row), null, 'six equal contributors explain nothing');
  const a = overrunByDimension(row, 'age');
  assert.ok(a.concentration < MIN_EXPLANATORY_SHARE);
});

test('a campaign under target has savings, not an overrun to explain', () => {
  const row = {
    cpr_target: 2000,
    breakdowns: { region: [{ dimension: 'Jakarta', spend: 1_000_000, result: 1_000 }] }
  };
  const a = overrunByDimension(row, 'region');
  assert.ok(a.overrun < 0);
  assert.equal(explain(row), null);
});

test('the dimension shown is the one that concentrates the overrun', () => {
  const row = {
    cpr_target: 1000,
    breakdowns: {
      // Spread evenly: explains nothing.
      age: [{ dimension: '18-24', spend: 3_000_000, result: 2_500 },
            { dimension: '25-34', spend: 3_000_000, result: 2_500 }],
      // One segment carries most of it: Reels is 800k of a 1.0M overrun.
      placement: [{ dimension: 'Feed',  spend: 5_100_000, result: 4_900 },
                  { dimension: 'Reels', spend:   900_000, result:   100 }]
    }
  };
  const best = bestDimension(row);
  assert.equal(best.dimension, 'placement');
  assert.equal(best.segments[0].dimension, 'Reels');
});

/* ---------- the whole engine, over a row that is only weekend-shaped ---------- */

test('seasonality reaches the engine, not just the tables', () => {
  const days = Array.from({ length: 21 }, (_, i) => {
    const date = new Date(Date.UTC(2026, 6, 5 + i)).toISOString().slice(0, 10);
    const dow = new Date(date + 'T00:00:00Z').getUTCDay();
    const f = [0.8, 1.05, 1.1, 1.1, 1.05, 1.05, 0.85][dow];
    return { date, spend: 1_000_000 * f, result: 1_000 * f, cpr: 1000 };
  });
  const row = {
    campaign_name: 'Weekend shaped', platform: 'META', channel: 'META',
    campaign_group: 'G', metric_type: 'Clicks',
    start_date: '2026-07-05', end_date: '2026-08-31',
    planned_budget: 58_000_000, planned_kpi: 58_000, cpr_target: 1000,
    expected_daily_spend: 1_000_000,
    yesterday_spend: days[days.length - 1].spend,
    yesterday_result: days[days.length - 1].result,
    actual_spend_to_date: days.reduce((a, d) => a + d.spend, 0),
    actual_result_to_date: days.reduce((a, d) => a + d.result, 0),
    daily: days
  };
  // The last day is a Saturday at 0.85 of plan — 15% under a flat expectation.
  const { findings, profile } = analyse([row, ...weekRows(3, [0.8, 1.05, 1.1, 1.1, 1.05, 1.05, 0.85])
    .map(r => ({ ...r, start_date: '2026-07-05', end_date: '2026-08-31' }))], '2026-07-25');
  assert.equal(profile.usable, true);
  assert.equal(findings.filter(f => f.kind === 'underpacing').length, 0,
    'a campaign delivering exactly to its weekday shape is not underpacing');
});
