/**
 * Generates the demo fixture.
 *
 * Deterministic: a seeded PRNG, so the same command produces the same file and a
 * diff in the fixture means someone changed the generator, not that the noise
 * moved. Real ad data is noisy, and a fixture without noise makes the anomaly
 * detector look better than it is.
 *
 * The set deliberately covers every branch the console has to survive:
 * on-track, warning and critical in both directions, a row with null metrics, a
 * campaign that has not started, and one that finished early.
 *
 * Usage: node scripts/make_fixture.mjs
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, '..', 'public', 'data', 'demo-dashboard.json');

/* mulberry32: small, fast, and reproducible across machines. */
function rng(seed) {
  return function () {
    seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = rng(20260809);
const jitter = (v, pct) => v * (1 + (rand() * 2 - 1) * pct);

const PERIOD = { start: '2026-08-01', end: '2026-08-31', as_of: '2026-08-09' };

/* Weekly seasonality, indexed by JS day-of-week (0 = Sunday).
 *
 * Delivery is not flat across the week, and pretending it was made the
 * projection band absurdly tight — under one percent on a three-week forecast,
 * which no media planner would believe. Indonesian consumer traffic dips into
 * the weekend and peaks midweek. These factors are illustrative rather than
 * measured; they exist so the day-of-week weighting and the projection range
 * have a real shape to work against instead of smooth synthetic noise. */
const DOW_FACTOR = [0.82, 1.02, 1.09, 1.11, 1.06, 1.04, 0.86];
const dowFactor = (isoDate) => DOW_FACTOR[new Date(isoDate + 'T00:00:00Z').getUTCDay()];
const DAY = 86400000;
const iso = d => d.toISOString().slice(0, 10);
function daysBetween(a, b) {
  return Math.floor((new Date(b + 'T00:00:00Z') - new Date(a + 'T00:00:00Z')) / DAY) + 1;
}

/* Smartfren-shaped groups. Names only; no identifiers anywhere. */
const GROUPS = [
  { group: 'SF 5G July - Aug 2026',        platform: 'TIKTOK',     channel: 'TIKTOK',     metric: 'Clicks',      cpr: 1950 },
  { group: 'SF 5G July - Aug 2026',        platform: 'META',       channel: 'META',       metric: 'Clicks',      cpr: 2100 },
  { group: 'SF Unlimited Booster',         platform: 'META',       channel: 'META',       metric: 'Conversion',  cpr: 42000 },
  { group: 'SF Unlimited Booster',         platform: 'SEM',        channel: 'GOOGLE',     metric: 'Conversion',  cpr: 38500 },
  { group: 'MyFren App Growth Q3',         platform: 'UAC',        channel: 'GOOGLE',     metric: 'App Install', cpr: 15500 },
  { group: 'MyFren App Growth Q3',         platform: 'TIKTOK',     channel: 'TIKTOK',     metric: 'App Install', cpr: 17200 },
  { group: 'Brand Always On 2026',         platform: 'YT',         channel: 'GOOGLE',     metric: 'Reach',       cpr: 85 },
  { group: 'Brand Always On 2026',         platform: 'DEMAND GEN', channel: 'GOOGLE',     metric: 'Session',     cpr: 6400 }
];

/* Scenarios.
 *
 * `pace` scales daily spend against the booked daily figure and `cprMul` scales
 * cost per result against target; KPI attainment falls out of the two, because
 * that is how it works in life — a campaign that spends to plan at target cost
 * hits its KPI, and one that pays 30% over target misses it by roughly as much.
 *
 * The mix matters as much as the definitions. An earlier version spread nine
 * scenarios evenly over thirty-two campaigns, so eight campaigns in nine had
 * something wrong with them and the alert feed carried ninety-five findings.
 * That is not what a managed portfolio looks like, and a console that shouts on
 * every row teaches people to stop reading it. Most campaigns are close to plan;
 * the problems are the minority they should be.
 */
const SCENARIOS = {
  on_track:         { pace: 1.00, cprMul: 0.99, wobble: 0.035 },
  over_warning:     { pace: 1.16, cprMul: 1.13 },
  over_critical:    { pace: 1.34, cprMul: 1.26 },
  under_warning:    { pace: 0.86, cprMul: 1.04 },
  under_critical:   { pace: 0.68, cprMul: 1.09 },
  efficient_winner: { pace: 0.99, cprMul: 0.74 },
  cpr_drifting:     { pace: 1.02, cprMul: 1.02, drift: 0.055 },
  spend_spike:      { pace: 1.01, cprMul: 1.01, spike: 3.1 },
  result_collapse:  { pace: 1.00, cprMul: 1.02, collapse: true }
};

/* One entry per generated campaign, shuffled deterministically so the problem
   campaigns are spread across groups and platforms rather than clustered in
   whichever group the round-robin happened to land on. */
const MIX = [
  ...Array(19).fill('on_track'),
  'over_warning', 'over_warning', 'over_critical',
  'under_warning', 'under_warning', 'under_critical',
  'efficient_winner', 'efficient_winner',
  'cpr_drifting', 'spend_spike', 'result_collapse',
  'on_track'
];
// Fisher-Yates against the same seeded generator: reproducible, not arbitrary.
for (let i = MIX.length - 1; i > 0; i--) {
  const j = Math.floor(rand() * (i + 1));
  [MIX[i], MIX[j]] = [MIX[j], MIX[i]];
}

/**
 * Delivery shape per campaign.
 *
 * CPM and CTR are drawn once per campaign rather than per day. Drawing them
 * daily made every campaign converge on the same blended CPM, which looks like
 * a bug in the console rather than like an ad account.
 *
 * Clicks come from impressions at a plausible click-through rate, not from
 * results. Deriving clicks from results gave the reach campaigns a 70% CTR,
 * because their "result" is millions of people reached.
 */
function delivery() {
  return { cpm: jitter(9500, 0.35), ctr: jitter(0.014, 0.45) };
}

function buildDaily(row, scenario, elapsed, shape) {
  const out = [];
  const start = new Date(row.start_date + 'T00:00:00Z');
  for (let i = 0; i < elapsed; i++) {
    const date = iso(new Date(start.getTime() + i * DAY));
    // An on-track campaign is not a flat line; it wobbles around plan by a few
    // percent, which is also what keeps the anomaly detector honest.
    const wobble = scenario.wobble || 0;
    const pace = scenario.pace * (1 + (rand() * 2 - 1) * wobble);
    // Day-to-day noise is kept under the 10% pacing threshold so an on-track
    // campaign is not flagged half the time by ordinary variation; the spike and
    // collapse scenarios are what the anomaly detector is meant to catch.
    let spend = jitter(row.expected_daily_spend * pace * dowFactor(date), 0.06);
    // A drifting campaign gets steadily more expensive per result.
    const driftMul = scenario.drift ? 1 + scenario.drift * i : 1;
    let result = (spend / (row.cpr_target * scenario.cprMul * driftMul));

    if (scenario.spike && i === elapsed - 1) spend *= scenario.spike;
    if (scenario.collapse && i === elapsed - 1) result *= 0.18;

    result = Math.max(0, Math.round(result));
    spend = Math.round(spend);
    const impressions = Math.round(spend / jitter(shape.cpm, 0.08) * 1000);
    out.push({
      date,
      spend,
      result,
      impressions: impressions,
      clicks: Math.round(impressions * jitter(shape.ctr, 0.18)),
      // cpr is stored so the trend detector reads a real series rather than
      // recomputing it from two other noisy numbers.
      cpr: result > 0 ? Math.round(spend / result) : null
    });
  }
  return out;
}

const rows = [];
let n = 0;
for (const g of GROUPS) {
  for (let k = 0; k < 4; k++) {
    const scenarioKey = MIX[n % MIX.length];
    const scenario = SCENARIOS[scenarioKey];
    n++;
    const seq = String(k + 1).padStart(2, '0');
    const name = `2026_Smartfren_${g.group.replace(/\s+/g, '_')}_${g.platform}_${g.metric.replace(/\s+/g, '')}_${seq}`;

    const totalDays = daysBetween(PERIOD.start, PERIOD.end);
    const plannedBudget = Math.round(jitter(160_000_000, 0.35) / 100) * 100;
    const expectedDaily = Math.round(plannedBudget / totalDays);
    const cprTarget = Math.round(jitter(g.cpr, 0.08));
    const plannedKpi = Math.round(plannedBudget / cprTarget);

    const row = {
      campaign_name: name,
      platform: g.platform,
      channel: g.channel,
      campaign_group: g.group,
      metric_type: g.metric,
      start_date: PERIOD.start,
      end_date: PERIOD.end,
      planned_budget: plannedBudget,
      planned_kpi: plannedKpi,
      cpr_target: cprTarget,
      expected_daily_spend: expectedDaily
    };

    const elapsed = daysBetween(PERIOD.start, PERIOD.as_of);
    const shape = delivery();
    const daily = buildDaily(row, scenario, elapsed, shape);
    const last = daily[daily.length - 1];

    row.yesterday_spend = last.spend;
    row.yesterday_result = last.result;
    row.actual_spend_to_date = daily.reduce((a, d) => a + d.spend, 0);
    row.actual_result_to_date = daily.reduce((a, d) => a + d.result, 0);
    row.daily = daily;
    row.breakdowns = buildBreakdowns(row, shape);
    row._scenario = scenarioKey; // stripped below; generator bookkeeping only
    rows.push(row);
  }
}

/* Dimension slices. Shares are fixed per dimension and jittered per campaign,
   so the totals reconcile with the campaign while the mix still varies. */
function split(total, shares) {
  const out = shares.map(s => ({ ...s, w: Math.max(0.001, jitter(s.w, 0.25)) }));
  const sum = out.reduce((a, s) => a + s.w, 0);
  return out.map(s => ({ ...s, value: total * (s.w / sum) }));
}
function buildBreakdowns(row, shape) {
  const spend = row.actual_spend_to_date ?? 0;
  const results = row.actual_result_to_date ?? 0;
  const mk = (shares) => split(1, shares).map(s => {
    const sp = Math.round(spend * s.value);
    const rs = Math.round(results * s.value * jitter(1, 0.18));
    const imp = Math.round(sp / jitter(shape.cpm, 0.14) * 1000);
    return {
      dimension: s.k,
      spend: sp,
      result: rs,
      // Jittered around the campaign's own CPM and CTR, so segments differ from
      // each other the way real placements do without drifting away from the
      // campaign they belong to.
      impressions: imp,
      clicks: Math.round(imp * jitter(shape.ctr, 0.22)),
      cpr: rs > 0 ? Math.round(sp / rs) : null
    };
  });
  return {
    age: mk([{ k: '18-24', w: .28 }, { k: '25-34', w: .34 }, { k: '35-44', w: .21 },
             { k: '45-54', w: .11 }, { k: '55-64', w: .04 }, { k: '65+', w: .02 }]),
    gender: mk([{ k: 'female', w: .48 }, { k: 'male', w: .50 }, { k: 'unknown', w: .02 }]),
    region: mk([{ k: 'Jakarta', w: .30 }, { k: 'West Java', w: .18 }, { k: 'East Java', w: .14 },
                { k: 'Central Java', w: .10 }, { k: 'Banten', w: .08 }, { k: 'North Sumatra', w: .06 },
                { k: 'South Sulawesi', w: .05 }, { k: 'Bali', w: .04 }, { k: 'Other', w: .05 }]),
    placement: mk([{ k: 'Feed', w: .42 }, { k: 'Stories', w: .21 }, { k: 'Reels', w: .24 },
                   { k: 'Search', w: .08 }, { k: 'Other', w: .05 }]),
    device: mk([{ k: 'Android', w: .72 }, { k: 'iOS', w: .24 }, { k: 'Desktop', w: .04 }]),
    // Audience segment is on the weekly review list every media team runs, and
    // it is what tells you how much budget sits at each funnel level.
    audience: mk([{ k: 'Broad', w: .46 }, { k: 'Lookalike 1%', w: .21 },
                  { k: 'Interest - Tech', w: .14 }, { k: 'Retargeting - Site', w: .12 },
                  { k: 'Customer list', w: .07 }])
  };
}

/* Edge cases the console must survive. These are added last so the round-robin
   above is not disturbed. */
const totalDays = daysBetween(PERIOD.start, PERIOD.end);

// 1. Reporting gap: the platform returned nothing. Must render as em dashes and
//    raise no findings, rather than appearing as a campaign spending zero.
rows.push({
  campaign_name: '2026_Smartfren_SF_5G_July_-_Aug_2026_META_Clicks_05_NoReport',
  platform: 'META', channel: 'META', campaign_group: 'SF 5G July - Aug 2026',
  metric_type: 'Clicks', start_date: PERIOD.start, end_date: PERIOD.end,
  planned_budget: 90_000_000, planned_kpi: 45_000, cpr_target: 2000,
  expected_daily_spend: Math.round(90_000_000 / totalDays),
  yesterday_spend: null, yesterday_result: null,
  actual_spend_to_date: null, actual_result_to_date: null,
  daily: [], breakdowns: {}, _scenario: 'no_report'
});

// 2. Not started: flighted later this month. Zero spend is correct here and
//    must not read as underpacing.
rows.push({
  campaign_name: '2026_Smartfren_MyFren_App_Growth_Q3_UAC_AppInstall_05_Upcoming',
  platform: 'UAC', channel: 'GOOGLE', campaign_group: 'MyFren App Growth Q3',
  metric_type: 'App Install', start_date: '2026-08-20', end_date: '2026-08-31',
  planned_budget: 45_000_000, planned_kpi: 2900, cpr_target: 15500,
  expected_daily_spend: Math.round(45_000_000 / 12),
  yesterday_spend: 0, yesterday_result: 0,
  actual_spend_to_date: 0, actual_result_to_date: 0,
  daily: [], breakdowns: {}, _scenario: 'not_started'
});

// 3. Finished early: fully delivered before the period ends.
(() => {
  const start = '2026-08-01', end = '2026-08-06';
  const days = daysBetween(start, end);
  const budget = 38_000_000;
  const expected = Math.round(budget / days);
  const shape = delivery();
  const daily = [];
  for (let i = 0; i < days; i++) {
    const date = iso(new Date(new Date(start + 'T00:00:00Z').getTime() + i * DAY));
    const spend = Math.round(jitter(expected * dowFactor(date), 0.06));
    const result = Math.round(spend / 1850);
    const impressions = Math.round(spend / jitter(shape.cpm, 0.08) * 1000);
    daily.push({ date,
      spend, result, impressions,
      clicks: Math.round(impressions * jitter(shape.ctr, 0.18)),
      cpr: result > 0 ? Math.round(spend / result) : null });
  }
  const row = {
    campaign_name: '2026_Smartfren_Brand_Always_On_2026_YT_Reach_05_Completed',
    platform: 'YT', channel: 'GOOGLE', campaign_group: 'Brand Always On 2026',
    metric_type: 'Reach', start_date: start, end_date: end,
    planned_budget: budget, planned_kpi: Math.round(budget / 1850), cpr_target: 1850,
    expected_daily_spend: expected,
    yesterday_spend: 0, yesterday_result: 0,
    actual_spend_to_date: daily.reduce((a, d) => a + d.spend, 0),
    actual_result_to_date: daily.reduce((a, d) => a + d.result, 0),
    daily, _scenario: 'completed'
  };
  row.breakdowns = buildBreakdowns(row, shape);
  rows.push(row);
})();

const clean = rows.map(({ _scenario, ...r }) => r);

const payload = {
  schema_version: 2,
  generated_at: '2026-08-09T07:00:00+07:00',
  is_demo_data: true,
  currency: 'Rp',
  period: PERIOD,
  // How long each metric family takes to stop moving, and how much of the past
  // the pipeline re-pulls each morning so restatements land. See schema.js.
  // as_of is the last complete day of data; last_refresh is when the pipeline
  // pulled it — the morning after. Settling time is counted from the pull.
  data_freshness: {
    settle_days: { spend: 1, result: 3 },
    refresh_window_days: 7,
    last_refresh: '2026-08-10T06:30:00+07:00'
  },
  kpi_targets: clean
};

mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, JSON.stringify(payload, null, 2) + '\n');

const scenarios = rows.reduce((a, r) => (a[r._scenario] = (a[r._scenario] || 0) + 1, a), {});
console.log(`Wrote ${OUT}`);
console.log(`${clean.length} campaign rows, ${clean.reduce((a, r) => a + (r.daily?.length || 0), 0)} daily points`);
console.log('scenarios:', scenarios);
