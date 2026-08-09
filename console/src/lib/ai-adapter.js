/**
 * The AI seam.
 *
 * The console's facts are decided by engine.js and are deterministic and tested.
 * This interface is where a language model may later improve the *language* and
 * add depth of diagnosis, without ever becoming the source of a number.
 *
 * Nothing here calls a network. CLAUDE.md forbids credentials and live services
 * in this project, and Hermes owns that boundary. Implementing a provider means
 * writing a class against this interface and passing it to setProvider; no view
 * changes.
 *
 * The rule a provider must honour: it may rewrite `title`, `why` and `action`,
 * and it may add `detail`. It may not invent or alter `evidence`, `severity` or
 * `moneyAtRisk`. If a provider fails or times out, the deterministic text is
 * used, so the console degrades to plain rather than to broken.
 */

/**
 * @typedef {Object} AIProvider
 * @property {string} name
 * @property {boolean} enabled
 * @property {(findings: object[], ctx: object) => Promise<object[]>} narrate
 * @property {(campaign: object, ctx: object) => Promise<object|null>} research
 */

/** The shipped provider: returns exactly what the engine produced. */
export const DisabledProvider = {
  name: 'disabled',
  enabled: false,

  async narrate(findings) {
    return findings;
  },

  async research(campaign) {
    return {
      campaign_name: campaign?.campaign_name ?? null,
      available: false,
      summary: 'Deeper research is unavailable in the demo build. ' +
               'Connect a provider to enable it.',
      sections: []
    };
  }
};

let provider = DisabledProvider;

export function setProvider(p) {
  if (!p || typeof p.narrate !== 'function' || typeof p.research !== 'function') {
    throw new TypeError('An AI provider must implement narrate() and research().');
  }
  provider = p;
}

export function getProvider() {
  return provider;
}

export function isAIEnabled() {
  return Boolean(provider && provider.enabled);
}

/** Fields a provider is allowed to change. Everything else is copied from the
 *  engine's finding, so a provider cannot quietly restate a number. */
const WRITABLE = ['title', 'why', 'action', 'detail'];

function mergeNarration(original, narrated) {
  if (!narrated || typeof narrated !== 'object') return original;
  const out = { ...original };
  for (const k of WRITABLE) {
    if (typeof narrated[k] === 'string' && narrated[k].trim()) out[k] = narrated[k];
  }
  return out;
}

/**
 * Ask the provider to phrase the findings better.
 * Falls back to the deterministic text on any failure, and enforces the
 * writable-field rule rather than trusting the provider to respect it.
 */
export async function narrateFindings(findings, ctx = {}, { timeoutMs = 8000 } = {}) {
  if (!isAIEnabled()) return { findings, narrated: false, reason: 'No AI provider configured.' };
  try {
    const raced = await Promise.race([
      provider.narrate(findings, ctx),
      new Promise((_, reject) => setTimeout(() => reject(new Error('AI provider timed out.')), timeoutMs))
    ]);
    if (!Array.isArray(raced) || raced.length !== findings.length) {
      return { findings, narrated: false, reason: 'Provider returned an unexpected shape.' };
    }
    return { findings: findings.map((f, i) => mergeNarration(f, raced[i])), narrated: true };
  } catch (err) {
    return { findings, narrated: false, reason: String(err?.message || err) };
  }
}

/** Deeper diagnosis for one campaign. Same failure posture. */
export async function researchCampaign(campaign, ctx = {}, { timeoutMs = 15000 } = {}) {
  if (!isAIEnabled()) return provider.research(campaign, ctx);
  try {
    return await Promise.race([
      provider.research(campaign, ctx),
      new Promise((_, reject) => setTimeout(() => reject(new Error('AI provider timed out.')), timeoutMs))
    ]);
  } catch (err) {
    return { campaign_name: campaign?.campaign_name ?? null, available: false,
             summary: `Research unavailable: ${err?.message || err}`, sections: [] };
  }
}

/**
 * The payload a provider would receive. Exported so Hermes can see exactly what
 * leaves the browser before wiring anything up, and so it is obvious that no
 * identifier is included.
 */
export function buildResearchContext(campaign, findings, period) {
  return {
    period,
    campaign: {
      campaign_name: campaign.campaign_name,
      platform: campaign.platform,
      channel: campaign.channel,
      campaign_group: campaign.campaign_group,
      metric_type: campaign.metric_type,
      planned_budget: campaign.planned_budget,
      planned_kpi: campaign.planned_kpi,
      cpr_target: campaign.cpr_target,
      actual_spend_to_date: campaign.actual_spend_to_date,
      actual_result_to_date: campaign.actual_result_to_date,
      daily: campaign.daily || []
    },
    findings: findings.map(f => ({
      kind: f.kind, severity: f.severity, evidence: f.evidence
    }))
  };
}
