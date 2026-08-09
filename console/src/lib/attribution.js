/**
 * Root cause: where a campaign's overrun actually sits.
 *
 * "Cost per result is 26% over target" tells someone there is a problem. It does
 * not tell them what to do. This decomposes the overrun across a breakdown
 * dimension so the finding can name the placement, age band or region carrying
 * it — which is the difference between an alert and an instruction.
 *
 * The arithmetic is exact rather than a heuristic, which is why it is worth
 * doing deterministically instead of asking a model to guess:
 *
 *     overrun            = spend − target × results
 *                        = Σ (spend_s − target × results_s)
 *     contribution_s     = spend_s − target × results_s
 *                        = results_s × (cpr_s − target)
 *
 * So every segment's contribution sums exactly to the campaign's overrun, and
 * each one factors into **volume** (how many results the segment bought) times
 * **rate premium** (how much each one cost over target). A segment can be over
 * target and barely matter because it is tiny; another can be marginally over
 * and dominate because it holds most of the spend. The pair is what tells you
 * which one to touch.
 *
 * Shares are expressed against the **gross** overrun — the sum of the segments
 * that are over target — not the net. Segments running under target offset the
 * ones running over, so a share of the net figure can exceed 100%, and telling
 * someone a placement carries 124% of the overrun reads as a broken number even
 * though the arithmetic is right. The offsetting saving is reported separately,
 * because it is the other half of the story: it is what would be lost by
 * throttling the whole campaign instead of the segment causing the problem.
 *
 * One honest limit: breakdowns arrive as flight-to-date totals, so this explains
 * where the overrun *is*, not what *changed* to cause it. A day-level breakdown
 * would give the second, and that is a contract change, not a maths change.
 */

import { isReported } from './schema.js';

/**
 * Decompose a campaign's cost-per-result overrun across one dimension.
 * Returns null when the campaign has no target, no overrun to explain, or no
 * usable segments — the caller shows nothing rather than an empty table.
 */
export function overrunByDimension(row, dimension) {
  const target = row?.cpr_target;
  const segments = row?.breakdowns?.[dimension];
  if (!isReported(target) || target <= 0 || !Array.isArray(segments) || !segments.length) return null;

  const usable = segments.filter(s => isReported(s?.spend) && isReported(s?.result) && s.result > 0);
  if (!usable.length) return null;

  const spendTotal = usable.reduce((a, s) => a + s.spend, 0);
  const resultTotal = usable.reduce((a, s) => a + s.result, 0);
  if (resultTotal <= 0) return null;

  const overrun = spendTotal - target * resultTotal;
  const contributions = usable.map(s => s.spend - target * s.result);
  const gross = contributions.filter(c => c > 0).reduce((a, c) => a + c, 0);
  const savings = -contributions.filter(c => c < 0).reduce((a, c) => a + c, 0);

  const rows = usable.map((s, i) => {
    const cpr = s.spend / s.result;
    const contribution = contributions[i];
    return {
      dimension: s.dimension,
      spend: s.spend,
      result: s.result,
      cpr,
      premium: cpr - target,
      contribution,
      spendShare: spendTotal > 0 ? (s.spend / spendTotal) * 100 : null,
      // Bounded 0-100 for a segment over target, and null for one under it,
      // which has no share of an overrun it is offsetting.
      share: gross > 0 && contribution > 0 ? (contribution / gross) * 100 : null,
      // The unbounded net share, kept for anyone reconciling the arithmetic.
      contributionShare: overrun !== 0 ? (contribution / overrun) * 100 : null
    };
  }).sort((a, b) => b.contribution - a.contribution);

  return {
    dimension,
    target,
    spend: spendTotal,
    result: resultTotal,
    cpr: spendTotal / resultTotal,
    overrun,
    gross,
    savings,
    segments: rows,
    // How concentrated the problem is: what share of the over-target cost the
    // single worst segment carries. A dimension where one segment carries most
    // of it is the one worth showing.
    concentration: gross > 0 && rows.length && rows[0].contribution > 0
      ? (rows[0].contribution / gross) * 100 : null
  };
}

/**
 * The dimension that explains the overrun best: the one whose worst segment
 * carries the largest share of it. Ties go to the earlier dimension in the list,
 * so the choice is stable between renders.
 */
export function bestDimension(row, dimensions) {
  let best = null;
  for (const d of dimensions || Object.keys(row?.breakdowns || {})) {
    const a = overrunByDimension(row, d);
    if (!a || !isReported(a.concentration)) continue;
    if (!best || a.concentration > best.concentration) best = a;
  }
  return best;
}

/**
 * A one-line cause for a finding, or null when nothing can be said.
 * Deliberately conservative: a segment that carries less than a quarter of the
 * overrun is not an explanation, and saying so anyway would be the kind of
 * confident noise this console exists to avoid.
 */
export const MIN_EXPLANATORY_SHARE = 25;

export function explain(row, dimensions) {
  const a = bestDimension(row, dimensions);
  if (!a || a.overrun <= 0) return null;
  const top = a.segments[0];
  if (!top || !isReported(top.share) || top.share < MIN_EXPLANATORY_SHARE) return null;
  return {
    dimension: a.dimension,
    segment: top.dimension,
    share: top.share,
    spendShare: top.spendShare,
    cpr: top.cpr,
    target: a.target,
    premium: top.premium,
    contribution: top.contribution,
    savings: a.savings,
    analysis: a
  };
}
