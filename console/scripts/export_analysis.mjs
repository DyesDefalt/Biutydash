/**
 * Export the engine's output as a static file.
 *
 * The console is a browser app, but an agent should not have to drive a browser
 * to find out what needs attention this morning. This writes the same ranked
 * findings, checklist and root causes the UI renders to
 * `public/data/analysis.json`, so an MCP server, a Slack digest or a scheduled
 * job can read the console's conclusions without scraping the DOM.
 *
 * It is derived, not authored: it is regenerated from the fixture and the same
 * library the UI imports, so the two cannot disagree. When Hermes wires real
 * data, the same script runs against the real payload.
 *
 * No identifier is included, exactly as in the UI — Campaign Name is the
 * identity, in the export as much as on screen.
 *
 * Usage: node scripts/export_analysis.mjs
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { validatePayload, freshnessOf } from '../src/lib/schema.js';
import { deriveAll } from '../src/lib/derive.js';
import { analyse, summarise, checklist, highlights, unsettledWindow } from '../src/lib/engine.js';
import { explain } from '../src/lib/attribution.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const IN = join(ROOT, 'public', 'data', 'demo-dashboard.json');
const OUT = join(ROOT, 'public', 'data', 'analysis.json');

const payload = JSON.parse(readFileSync(IN, 'utf8'));
const validation = validatePayload(payload);
if (!validation.ok) {
  console.error('FAIL the payload did not validate; refusing to export an analysis of it:');
  for (const e of validation.errors) console.error(`  - ${e}`);
  process.exit(1);
}

const asOf = payload.period?.as_of || null;
const freshness = freshnessOf(payload);
const rows = deriveAll(payload.kpi_targets, asOf);
const { findings, failures, skipped, profile } = analyse(rows, asOf, freshness);
const list = checklist(findings);
const byName = new Map(rows.map(r => [r.campaign_name, r]));

// Cost attribution answers a cost question. A KPI shortfall is about volume.
const EXPLAINABLE = new Set(['cpr_above_target']);

const withCause = findings.map(f => {
  const out = {
    priority: f.priority,
    severity: f.severity,
    kind: f.kind,
    provisional: Boolean(f.provisional),
    campaign_name: f.scope?.campaign_name ?? null,
    platform: f.scope?.platform ?? null,
    channel: f.scope?.channel ?? null,
    campaign_group: f.scope?.campaign_group ?? null,
    metric_type: f.scope?.metric_type ?? null,
    title: f.title,
    why: f.why,
    action: f.action,
    evidence: f.evidence,
    money_at_risk: f.moneyAtRisk,
    days_running: f.daysRunning
  };
  if (EXPLAINABLE.has(f.kind)) {
    const cause = explain(byName.get(f.scope?.campaign_name));
    if (cause) {
      out.root_cause = {
        dimension: cause.dimension,
        segment: cause.segment,
        share_of_overrun_pct: cause.share,
        share_of_spend_pct: cause.spendShare,
        cpr: cause.cpr,
        target: cause.target
      };
    }
  }
  return out;
});

const unsettled = unsettledWindow(asOf, freshness);

const out = {
  schema_version: 2,
  is_demo_data: payload.is_demo_data === true,
  generated_from: 'public/data/demo-dashboard.json',
  period: payload.period ?? null,
  currency: payload.currency ?? 'Rp',
  data_freshness: {
    ...freshness,
    unsettled_result_days: unsettled.resultDays,
    unsettled_spend_days: unsettled.spendDays,
    note: 'Figures inside the unsettled window may still rise; findings resting on them ' +
          'are flagged provisional. The pipeline re-pulls the refresh window each morning.'
  },
  seasonality: {
    usable: profile?.usable ?? false,
    factors: profile?.factors ?? null,
    observations: profile?.observations ?? 0,
    note: 'Day-of-week factors fitted across the portfolio. Pacing compares yesterday against ' +
          'the booked daily budget scaled by the factor for that weekday.'
  },
  summary: summarise(findings),
  checklist: {
    limit: list.items.length + list.heldBack,
    held_back: list.heldBack,
    items: list.items.map(f => ({
      priority: f.priority, severity: f.severity, kind: f.kind,
      campaign_name: f.scope?.campaign_name ?? null,
      action: f.action, money_at_risk: f.moneyAtRisk
    }))
  },
  findings: withCause,
  highlights: highlights(rows, asOf).map(h => ({
    kind: h.kind, campaign_name: h.scope?.campaign_name ?? null,
    platform: h.scope?.platform ?? null, title: h.title, evidence: h.evidence
  })),
  not_judged: skipped,
  detector_failures: failures
};

const json = JSON.stringify(out, null, 2) + '\n';
if (/campaign_id|campaignId/.test(json)) {
  console.error('FAIL the export carries an identifier; Campaign Name is the identity.');
  process.exit(1);
}
writeFileSync(OUT, json);

console.log(`Wrote ${OUT}`);
console.log(`${out.findings.length} findings (${out.summary.critical} critical, ` +
            `${out.summary.warn} warn, ${out.summary.info} info), ` +
            `${out.findings.filter(f => f.root_cause).length} with a named root cause`);
console.log(`${out.checklist.items.length} checklist items, ${out.checklist.held_back} held back`);
