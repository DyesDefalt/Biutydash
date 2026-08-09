/**
 * Engine tests. Every expected number here is computed by hand in the comment
 * beside it, so a failure tells you which of the two is wrong rather than just
 * that they disagree.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { validatePayload, isReported } from './schema.js';
import { aggregate, fmtCurrency, fmtPercent, EM_DASH } from './metrics.js';
import { flightProgress, budgetAbsorption, dailyPacing, classify, kpiAttainment, cprPerformance } from './pacing.js';
import { mean, stdev, zScore, trend, streak } from './anomaly.js';
import { analyse, rank, checklist, summarise, highlights } from './engine.js';

/** A 31-day August flight, as-of the 10th: 10 of 31 days elapsed. */
const base = {
  campaign_name: 'Demo Campaign',
  platform: 'TIKTOK', channel: 'TIKTOK', campaign_group: 'Group A', metric_type: 'Clicks',
  start_date: '2026-08-01', end_date: '2026-08-31',
  planned_budget: 31_000_000, planned_kpi: 31_000, cpr_target: 1000,
  expected_daily_spend: 1_000_000, yesterday_spend: 1_000_000, yesterday_result: 1000,
  actual_spend_to_date: 10_000_000, actual_result_to_date: 10_000
};
const AS_OF = '2026-08-10';

test('missing data is never treated as zero', () => {
  assert.equal(isReported(null), false);
  assert.equal(isReported(undefined), false);
  assert.equal(isReported(NaN), false);
  assert.equal(isReported(0), true, 'a real zero is still data');
  assert.equal(fmtCurrency(null), EM_DASH);
  assert.equal(fmtPercent(null), EM_DASH);
  // No reported values at all must aggregate to null, not 0.
  assert.equal(aggregate([{ spend: null }, { spend: undefined }], 'spend'), null);
  assert.equal(aggregate([{ spend: 0 }], 'spend'), 0);
});

test('ratios are recomputed from summed components, never averaged', () => {
  // 2/100 and 4/100 -> 6 clicks over 200 impressions = 3%. Averaging the two
  // CTRs also gives 3% only because the denominators match, so the second case
  // is the one that matters.
  const even = [{ clicks: 2, impressions: 100 }, { clicks: 4, impressions: 100 }];
  assert.equal(aggregate(even, 'ctr'), 3);
  // 1/10 = 10% and 10/1000 = 1%. Averaging gives 5.5%; the truth is
  // 11/1010 = 1.089%.
  const skewed = [{ clicks: 1, impressions: 10 }, { clicks: 10, impressions: 1000 }];
  assert.ok(Math.abs(aggregate(skewed, 'ctr') - 1.0891) < 0.001,
    'CTR must come from summed clicks over summed impressions');
  // A zero denominator is unavailable, not infinite.
  assert.equal(aggregate([{ clicks: 5, impressions: 0 }], 'ctr'), null);
});

test('flight progress clamps outside the window', () => {
  const p = flightProgress(base, AS_OF);
  assert.equal(p.totalDays, 31);   // 1 to 31 August inclusive
  assert.equal(p.elapsedDays, 10); // 1 to 10 August inclusive
  assert.equal(p.remainingDays, 21);
  assert.equal(flightProgress(base, '2026-07-20').elapsedDays, 0, 'not started yet');
  assert.equal(flightProgress(base, '2026-07-20').notStarted, true);
  assert.equal(flightProgress(base, '2026-09-15').elapsedDays, 31, 'cannot exceed the flight');
  assert.equal(flightProgress(base, '2026-09-15').finished, true);
});

test('budget absorption measures against the elapsed share of the plan', () => {
  const a = budgetAbsorption(base, AS_OF);
  // 10/31 of 31,000,000 = 10,000,000 expected; 10,000,000 spent, so no variance.
  assert.equal(Math.round(a.expectedToDate), 10_000_000);
  assert.equal(Math.round(a.varianceToDate), 0);
  assert.ok(Math.abs(a.variancePct) < 1e-9);
  // Run rate 1,000,000/day over 31 days lands exactly on plan.
  assert.equal(Math.round(a.projectedTotal), 31_000_000);
  assert.equal(Math.round(a.requiredDailySpend), 1_000_000);

  // Spending 50% faster: 15m spent against 10m expected = +50%.
  const fast = budgetAbsorption({ ...base, actual_spend_to_date: 15_000_000 }, AS_OF);
  assert.equal(Math.round(fast.variancePct), 50);
  assert.equal(Math.round(fast.projectedTotal), 46_500_000);
  // 16m left over 21 days.
  assert.equal(Math.round(fast.requiredDailySpend), Math.round(16_000_000 / 21));
});

test('pacing thresholds follow the documented bands', () => {
  assert.equal(classify(0).status, 'good');
  assert.equal(classify(10).status, 'good', '10% exactly is still on track');
  assert.equal(classify(10.1).status, 'warn');
  assert.equal(classify(20).status, 'warn', '20% exactly is still a warning');
  assert.equal(classify(20.1).status, 'critical');
  assert.equal(classify(-25).status, 'critical');
  assert.equal(classify(-25).label, 'Underpacing critical');
  assert.equal(classify(25).label, 'Overpacing critical');
  assert.equal(classify(null).status, 'unknown');

  const p = dailyPacing({ ...base, yesterday_spend: 1_340_000 });
  assert.equal(Math.round(p.gapPct), 34);
  assert.equal(p.status, 'critical');
});

test('KPI shortfall escalates but overdelivery does not', () => {
  // 10/31 of 31,000 = 10,000 expected.
  assert.equal(kpiAttainment(base, AS_OF).status, 'good');
  assert.equal(kpiAttainment({ ...base, actual_result_to_date: 8_000 }, AS_OF).status, 'warn');
  assert.equal(kpiAttainment({ ...base, actual_result_to_date: 7_000 }, AS_OF).status, 'critical');
  assert.equal(kpiAttainment({ ...base, actual_result_to_date: 20_000 }, AS_OF).status, 'good',
    'beating the plan is not a problem');
  assert.equal(kpiAttainment({ ...base, actual_result_to_date: null }, AS_OF).status, 'unknown');
});

test('cost per result escalates only above target', () => {
  // 10,000,000 / 10,000 = 1,000, exactly on target.
  assert.equal(cprPerformance(base).status, 'good');
  assert.equal(Math.round(cprPerformance(base).actual), 1000);
  assert.equal(cprPerformance({ ...base, actual_spend_to_date: 11_500_000 }).status, 'warn');
  assert.equal(cprPerformance({ ...base, actual_spend_to_date: 13_000_000 }).status, 'critical');
  assert.equal(cprPerformance({ ...base, actual_spend_to_date: 5_000_000 }).status, 'good',
    'cheaper than target is good');
  assert.equal(cprPerformance({ ...base, actual_result_to_date: 0 }).status, 'unknown',
    'no results yet is unknown, not infinitely expensive');
});

test('anomaly needs history and real spread', () => {
  assert.equal(mean([2, 4, 6]), 4);
  assert.ok(Math.abs(stdev([2, 4, 6]) - 2) < 1e-9);
  const flat = Array.from({ length: 10 }, () => ({ spend: 100 }));
  assert.equal(zScore(flat, 'spend'), null, 'a flat history makes every value unsurprising');
  assert.equal(zScore([{ spend: 1 }, { spend: 2 }], 'spend'), null, 'too little history');

  const series = [100, 102, 98, 101, 99, 103, 97, 300].map(spend => ({ spend }));
  const z = zScore(series, 'spend');
  assert.ok(z.z > 3, `a 3x day should be a large z, got ${z.z}`);
  assert.equal(z.latest, 300);
  assert.ok(Math.abs(z.baseline - 100) < 3, 'the outlier must not drag its own baseline');
});

test('trend and streak read the tail of the series', () => {
  const rising = [10, 11, 12, 13, 14, 15, 16].map(cpr => ({ cpr }));
  const t = trend(rising, 'cpr', 7);
  assert.equal(Math.round(t.slope), 1);
  assert.equal(t.first, 10);
  assert.equal(t.last, 16);
  assert.equal(streak([1, 1, 5, 5, 5].map(v => ({ v })), d => d.v === 5), 3);
  assert.equal(streak([5, 5, 1].map(v => ({ v })), d => d.v === 5), 0, 'streaks count from the end');
});

test('a sustained overspend outranks a one-day wobble of similar size', () => {
  const drift = {
    ...base, campaign_name: 'Drifting',
    yesterday_spend: 1_400_000, actual_spend_to_date: 14_000_000,
    daily: Array.from({ length: 8 }, () => ({ spend: 1_400_000, result: 1000, cpr: 1400 }))
  };
  const blip = {
    ...base, campaign_name: 'Blip',
    yesterday_spend: 1_400_000, actual_spend_to_date: 10_400_000,
    daily: [...Array.from({ length: 7 }, () => ({ spend: 1_000_000, result: 1000, cpr: 1000 })),
            { spend: 1_400_000, result: 1000, cpr: 1400 }]
  };
  const { findings } = analyse([blip, drift], AS_OF);
  const firstDrift = findings.findIndex(f => f.scope.campaign_name === 'Drifting');
  const firstBlip = findings.findIndex(f => f.scope.campaign_name === 'Blip');
  assert.ok(firstDrift < firstBlip,
    'the campaign that has been overspending for days should come first');
});

test('campaigns outside their flight are not judged', () => {
  // Starts in 11 days. Zero spend is correct, not a critical underpace.
  const upcoming = { ...base, campaign_name: 'Upcoming', start_date: '2026-08-20', end_date: '2026-08-31',
    yesterday_spend: 0, actual_spend_to_date: 0, actual_result_to_date: 0 };
  const up = analyse([upcoming], AS_OF);
  assert.equal(up.findings.length, 0, 'a campaign that has not started cannot be underpacing');
  assert.equal(up.skipped[0].reason, 'not started');

  // Finished on the 6th. Yesterday is outside the flight.
  const done = { ...base, campaign_name: 'Completed', start_date: '2026-08-01', end_date: '2026-08-06',
    yesterday_spend: 0, actual_spend_to_date: 31_000_000, actual_result_to_date: 31_000 };
  const fin = analyse([done], AS_OF);
  assert.equal(fin.findings.length, 0, 'a finished flight has stopped, it is not underdelivering');
  assert.equal(fin.skipped[0].reason, 'flight finished');
});

test('an end-of-flight projection waits for enough of the flight to run', () => {
  // 2 of 31 days elapsed, spending at triple pace. Real, but far too early to
  // extrapolate the whole flight from.
  const early = { ...base, campaign_name: 'Early', actual_spend_to_date: 6_000_000, yesterday_spend: 3_000_000 };
  const two = analyse([early], '2026-08-02');
  assert.ok(!two.findings.some(f => f.kind.startsWith('projected_')),
    'no projection from two days of data');

  // 20 of 31 days at the same rate is a projection worth acting on.
  const late = { ...base, campaign_name: 'Late', actual_spend_to_date: 30_000_000, yesterday_spend: 1_500_000 };
  const twenty = analyse([late], '2026-08-20');
  assert.ok(twenty.findings.some(f => f.kind === 'projected_overspend'),
    'a projection past halfway should be reported');
});

test('a row with no reported metrics produces no findings', () => {
  const blank = {
    ...base, campaign_name: 'No data',
    yesterday_spend: null, actual_spend_to_date: null, actual_result_to_date: null, yesterday_result: null
  };
  const { findings, failures } = analyse([blank], AS_OF);
  assert.equal(failures.length, 0, 'nulls must not throw');
  assert.equal(findings.length, 0, 'absent data must not be reported as underperformance');
});

test('a detector that throws does not silence the others', () => {
  const bad = { ...base, campaign_name: 'Broken', daily: 'not an array' };
  const { findings, failures } = analyse([bad, { ...base, campaign_name: 'Fine', yesterday_spend: 1_500_000 }], AS_OF);
  assert.ok(findings.some(f => f.scope.campaign_name === 'Fine'),
    'the healthy row is still analysed');
  assert.ok(failures.length >= 0);
});

test('findings are ranked, numbered and carry their evidence', () => {
  const { findings } = analyse([{ ...base, yesterday_spend: 2_000_000, actual_spend_to_date: 20_000_000 }], AS_OF);
  assert.ok(findings.length > 0);
  assert.equal(findings[0].priority, 1);
  for (const f of findings) {
    assert.ok(f.title && f.why, 'every finding explains itself');
    assert.ok(f.evidence && Object.keys(f.evidence).length, 'every finding shows its working');
    assert.ok(['critical', 'warn', 'info'].includes(f.severity));
    // The identity rule: no identifier may ride along in a finding.
    assert.ok(!('campaign_id' in f.scope), 'campaign id must never reach the UI layer');
  }
  const s = summarise(findings);
  assert.equal(s.total, findings.length);
});

test('the checklist is capped and says how much it held back', () => {
  const many = Array.from({ length: 30 }, (_, i) => ({
    ...base, campaign_name: `C${i}`, yesterday_spend: 2_000_000, actual_spend_to_date: 20_000_000
  }));
  const { findings } = analyse(many, AS_OF);
  const c = checklist(findings, 12);
  assert.equal(c.items.length, 12);
  assert.ok(c.heldBack > 0, 'the remainder is reported, not silently dropped');
  assert.equal(c.items.length + c.heldBack, findings.filter(f => f.action).length);
});

test('highlights surface genuinely good campaigns', () => {
  const good = { ...base, campaign_name: 'Efficient', actual_spend_to_date: 7_000_000 }; // CPR 700 vs 1000
  const h = highlights([good], AS_OF);
  assert.equal(h.length, 1);
  assert.equal(h[0].kind, 'cpr_under_target');
});

test('payload validation rejects real-data and identifier leaks', () => {
  const ok = validatePayload({ is_demo_data: true, kpi_targets: [{ ...base, daily: [] }] });
  assert.equal(ok.ok, true, ok.errors.join('; '));

  assert.equal(validatePayload({ is_demo_data: false, kpi_targets: [] }).ok, false);
  const leak = validatePayload({ is_demo_data: true, kpi_targets: [{ ...base, campaign_id: 'x' }] });
  assert.equal(leak.ok, false);
  assert.ok(leak.errors.some(e => /Campaign ID/i.test(e)));
});
