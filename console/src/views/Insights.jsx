/**
 * Insights / Alerts — the ranked feed and the operating checklist.
 *
 * The checklist is the answer to "what do I do today", ordered by severity,
 * then by money at risk, then by how long the problem has been true. It is
 * capped, and it says how many findings it held back, because a list of sixty
 * actions is not a plan and quietly truncating one is worse than admitting it.
 *
 * Ticks are stored in this browser only. Nothing here writes to an ad platform:
 * the integration Hermes will build is read-only, and a checkbox that looked
 * like it had paused a campaign would be a dangerous piece of theatre.
 */

import { useEffect, useMemo, useState } from 'react';
import { Section, StatusPill, Evidence } from '../components/ui.jsx';
import { FindingRow, ChecklistItem } from '../components/findings.jsx';
import { fmtCurrencyCompact, fmtPercent } from '../lib/metrics.js';
import { isAIEnabled, researchCampaign, buildResearchContext } from '../lib/ai-adapter.js';
import { explain } from '../lib/attribution.js';

const DONE_KEY = 'sf-console-checklist-done';
const SNOOZE_KEY = 'sf-console-snoozed';
const SEVERITIES = ['critical', 'warn', 'info'];
const SNOOZE_DAYS = 3;

/* Findings whose cause is worth naming.
 *
 * Cost per result only. Pacing and anomaly findings are about a single day, and
 * a flight-to-date breakdown cannot explain a single day. A KPI shortfall is a
 * question about volume, not about cost, so decomposing the *cost* overrun and
 * presenting it as the reason for a *results* miss would be attaching a correct
 * number to the wrong question. */
const EXPLAINABLE = new Set(['cpr_above_target']);

function loadDone() {
  try { return new Set(JSON.parse(localStorage.getItem(DONE_KEY) || '[]')); }
  catch { return new Set(); }
}

function loadSnoozed() {
  try { return JSON.parse(localStorage.getItem(SNOOZE_KEY) || '{}'); }
  catch { return {}; }
}

export default function Insights({ rows, currency, asOf, analysis, summary, checklist, highlights, period }) {
  const [done, setDone] = useState(loadDone);
  const [snoozed, setSnoozed] = useState(loadSnoozed);
  const [severity, setSeverity] = useState('all');
  const [research, setResearch] = useState(null);
  const [researchFor, setResearchFor] = useState('');

  useEffect(() => {
    localStorage.setItem(DONE_KEY, JSON.stringify([...done]));
  }, [done]);

  useEffect(() => {
    localStorage.setItem(SNOOZE_KEY, JSON.stringify(snoozed));
  }, [snoozed]);

  const toggle = (id) => setDone(prev => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  const today = new Date().toISOString().slice(0, 10);
  const snoozedUntil = (id) => (snoozed[id] && snoozed[id] > today ? snoozed[id] : null);

  const toggleSnooze = (f) => setSnoozed(prev => {
    const next = { ...prev };
    if (snoozedUntil(f.id)) { delete next[f.id]; return next; }
    const until = new Date(Date.now() + SNOOZE_DAYS * 86400000).toISOString().slice(0, 10);
    next[f.id] = until;
    return next;
  });

  const byName = useMemo(
    () => new Map(rows.map(r => [r.campaign_name, r])), [rows]);

  /* Root cause is computed once per finding rather than inside the row, so the
     same decomposition backs the checklist item and the feed entry. */
  const causes = useMemo(() => {
    const m = new Map();
    for (const f of analysis.findings) {
      if (!EXPLAINABLE.has(f.kind)) continue;
      const row = byName.get(f.scope?.campaign_name);
      if (row) {
        const c = explain(row);
        if (c) m.set(f.id, c);
      }
    }
    return m;
  }, [analysis.findings, byName]);

  const feed = useMemo(
    () => (severity === 'all'
      ? analysis.findings
      : analysis.findings.filter(f => f.severity === severity)),
    [analysis.findings, severity]);

  const liveChecklist = checklist.items.filter(f => !snoozedUntil(f.id));
  const openCount = liveChecklist.filter(f => !done.has(f.id)).length;

  /* Signal quality. Practitioner guidance puts a healthy actionable rate at
     30-50%; under 10% means the feed is noise and people have stopped reading
     it. The console measures its own, locally, so a thresholds conversation can
     be had with a number rather than a feeling. */
  const acted = checklist.items.filter(f => done.has(f.id)).length;
  const dismissed = Object.keys(snoozed).filter(id => snoozed[id] > today).length;
  const judged = acted + dismissed;
  const actionableRate = judged > 0 ? (acted / judged) * 100 : null;

  async function runResearch(name) {
    setResearchFor(name);
    setResearch({ pending: true });
    const row = rows.find(r => r.campaign_name === name);
    const forRow = analysis.findings.filter(f => f.scope?.campaign_name === name);
    const ctx = buildResearchContext(row, forRow, period);
    const out = await researchCampaign(row, ctx);
    setResearch(out);
  }

  return (
    <>
      <div className="kpis kpis-4">
        <div className="card kpi">
          <div className="kpi-label">CRITICAL</div>
          <div className="kpi-value num">{summary.critical}</div>
          <div className="kpi-sub"><StatusPill status="critical" label="Act today" /></div>
        </div>
        <div className="card kpi">
          <div className="kpi-label">WARNING</div>
          <div className="kpi-value num">{summary.warn}</div>
          <div className="kpi-sub"><StatusPill status="warn" label="Watch" /></div>
        </div>
        <div className="card kpi">
          <div className="kpi-label">INFORMATIONAL</div>
          <div className="kpi-value num">{summary.info}</div>
          <div className="kpi-sub"><span>Context, not action</span></div>
        </div>
        <div className="card kpi">
          <div className="kpi-label">MONEY AT STAKE</div>
          <div className="kpi-value num">{fmtCurrencyCompact(summary.moneyAtRisk, currency)}</div>
          <div className="kpi-sub">
            <span>Summed variance and premium across findings</span>
            {summary.provisional ? (
              <span className="tag tag-prov">{summary.provisional} provisional</span>
            ) : null}
          </div>
        </div>
      </div>

      <div className="split split-wide">
        <Section title="Operating checklist"
                 sub={`What to do today, highest priority first · ${openCount} of ${checklist.items.length} open`}
                 right={done.size ? (
                   <button type="button" className="ghost" onClick={() => setDone(new Set())}>
                     Clear ticks
                   </button>
                 ) : null}>
          {checklist.items.length ? (
            <>
              <ol className="checklist">
                {liveChecklist.map(f => (
                  <ChecklistItem key={f.id + f.priority} finding={f} currency={currency}
                                 cause={causes.get(f.id)}
                                 done={done.has(f.id)} onToggle={() => toggle(f.id)} />
                ))}
              </ol>
              {checklist.heldBack || dismissed ? (
                <p className="footnote">
                  {checklist.heldBack ? (
                    <>
                      {checklist.heldBack} further finding{checklist.heldBack > 1 ? 's are' : ' is'} below the
                      cut and {checklist.heldBack > 1 ? 'remain' : 'remains'} in the feed below. The list is
                      capped so it stays a plan rather than a backlog.{' '}
                    </>
                  ) : null}
                  {dismissed ? `${dismissed} snoozed item${dismissed > 1 ? 's are' : ' is'} hidden until it returns.` : null}
                </p>
              ) : null}
            </>
          ) : (
            <div className="empty">Nothing needs a decision in this slice of the portfolio.</div>
          )}
        </Section>

        <Section title="Best highlights"
                 sub="What is working, so budget has somewhere to move to">
          {highlights.length ? (
            <div className="highlights">
              {highlights.map(h => (
                <div className="card highlight" key={h.kind + h.scope.campaign_name}>
                  <div className="finding-title">{h.title}</div>
                  <div className="finding-meta">
                    <span className="tag">{h.scope.platform}</span>
                    <span className="tag">{h.scope.campaign_group}</span>
                  </div>
                  <Evidence evidence={h.evidence} formats={h.formats} currency={currency} />
                </div>
              ))}
            </div>
          ) : (
            <div className="empty">No campaign is beating its plan by more than 10% right now.</div>
          )}
        </Section>
      </div>

      <Section title="Alert feed"
               sub={`${analysis.findings.length} findings, ranked by severity, money at risk and persistence`}
               right={
                 <div className="seg" role="group" aria-label="Filter by severity">
                   {['all', ...SEVERITIES].map(s => (
                     <button key={s} type="button" className={s === severity ? 'active' : ''}
                             onClick={() => setSeverity(s)}>{s}</button>
                   ))}
                 </div>
               }>
        {feed.length ? (
          <div className="findings">
            {feed.map(f => (
              <FindingRow key={f.id + f.priority} finding={f} currency={currency}
                          cause={causes.get(f.id)}
                          snoozedUntil={snoozedUntil(f.id)}
                          onSnooze={toggleSnooze} />
            ))}
          </div>
        ) : (
          <div className="empty">No {severity === 'all' ? '' : `${severity} `}findings in this slice.</div>
        )}
      </Section>

      <Section title="Signal quality"
               sub="Whether this feed is worth reading, measured rather than assumed">
        <div className="card signal">
          <div className="signal-grid">
            <div>
              <div className="kpi-label">FINDINGS</div>
              <div className="signal-value num">{summary.total}</div>
              <p>{checklist.items.length} on today's checklist</p>
            </div>
            <div>
              <div className="kpi-label">ACTED ON</div>
              <div className="signal-value num">{acted}</div>
              <p>ticked in this browser</p>
            </div>
            <div>
              <div className="kpi-label">SNOOZED</div>
              <div className="signal-value num">{dismissed}</div>
              <p>judged not worth acting on</p>
            </div>
            <div>
              <div className="kpi-label">ACTIONABLE RATE</div>
              <div className="signal-value num">
                {actionableRate == null ? '—' : fmtPercent(actionableRate, 0)}
              </div>
              <p>
                {actionableRate == null ? 'no items judged yet'
                  : actionableRate >= 30 ? 'inside the healthy band'
                  : 'below the healthy band — retune thresholds'}
              </p>
            </div>
          </div>
          <p className="footnote">
            An alert that fires every day whether or not anything is wrong is worse than no alert:
            it teaches people to stop reading. Practitioner guidance puts a healthy actionable rate
            at roughly 30–50%; below 10% the feed is noise. This is measured from what you tick and
            what you snooze, stored in this browser only, so the thresholds in
            <code> schema.js</code> can be argued about with a number rather than a feeling.
          </p>
        </div>
      </Section>

      <Section title="Deeper research"
               sub="Campaign-level diagnosis through the AI adapter"
               right={<StatusPill status={isAIEnabled() ? 'good' : 'unknown'}
                                 label={isAIEnabled() ? 'Provider connected' : 'No provider configured'} />}>
        <div className="card research">
          <label className="inline-field">
            CAMPAIGN
            <select value={researchFor} onChange={e => runResearch(e.target.value)}>
              <option value="">Choose a campaign…</option>
              {rows.map(r => (
                <option key={r.campaign_name} value={r.campaign_name}>{r.campaign_name}</option>
              ))}
            </select>
          </label>
          {research?.pending ? <p className="muted">Researching…</p> : null}
          {research && !research.pending ? (
            <>
              <p>{research.summary}</p>
              {(research.sections || []).map((s, i) => (
                <div key={i}>
                  <h3>{s.title}</h3>
                  <p>{s.body}</p>
                </div>
              ))}
            </>
          ) : null}
          <p className="footnote">
            The console's numbers are computed deterministically and unit tested; a provider may only
            improve the wording of a finding and add diagnosis. It cannot alter evidence, severity or
            money at risk — that rule is enforced in <code>src/lib/ai-adapter.js</code> rather than
            requested of the provider.
          </p>
        </div>
      </Section>

      {analysis.skipped.length || analysis.failures.length ? (
        <Section title="What the engine did not judge"
                 sub="Stated rather than hidden, so a quiet feed is never mistaken for a healthy one">
          {analysis.skipped.length ? (
            <p className="footnote">
              <strong>{analysis.skipped.length} campaign{analysis.skipped.length > 1 ? 's' : ''} skipped</strong> on{' '}
              {asOf}: {analysis.skipped.map(s => `${s.campaign_name} (${s.reason})`).join('; ')}.
              A campaign outside its flight window has not underspent, it is not running.
            </p>
          ) : null}
          {analysis.failures.length ? (
            <div className="notice notice-warn">
              <strong>{analysis.failures.length} detector failure{analysis.failures.length > 1 ? 's' : ''}.</strong>
              <ul>
                {analysis.failures.map((f, i) => (
                  <li key={i}>{f.campaign_name} · {f.detector}: {f.message}</li>
                ))}
              </ul>
            </div>
          ) : null}
        </Section>
      ) : null}
    </>
  );
}
