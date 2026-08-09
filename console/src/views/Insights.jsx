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
import { fmtCurrencyCompact } from '../lib/metrics.js';
import { isAIEnabled, researchCampaign, buildResearchContext } from '../lib/ai-adapter.js';

const DONE_KEY = 'sf-console-checklist-done';
const SEVERITIES = ['critical', 'warn', 'info'];

function loadDone() {
  try { return new Set(JSON.parse(localStorage.getItem(DONE_KEY) || '[]')); }
  catch { return new Set(); }
}

export default function Insights({ rows, currency, asOf, analysis, summary, checklist, highlights, period }) {
  const [done, setDone] = useState(loadDone);
  const [severity, setSeverity] = useState('all');
  const [research, setResearch] = useState(null);
  const [researchFor, setResearchFor] = useState('');

  useEffect(() => {
    localStorage.setItem(DONE_KEY, JSON.stringify([...done]));
  }, [done]);

  const toggle = (id) => setDone(prev => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  const feed = useMemo(
    () => (severity === 'all'
      ? analysis.findings
      : analysis.findings.filter(f => f.severity === severity)),
    [analysis.findings, severity]);

  const openCount = checklist.items.filter(f => !done.has(f.id)).length;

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
          <div className="kpi-sub"><span>Summed variance and premium across findings</span></div>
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
                {checklist.items.map(f => (
                  <ChecklistItem key={f.id + f.priority} finding={f} currency={currency}
                                 done={done.has(f.id)} onToggle={() => toggle(f.id)} />
                ))}
              </ol>
              {checklist.heldBack ? (
                <p className="footnote">
                  {checklist.heldBack} further finding{checklist.heldBack > 1 ? 's are' : ' is'} below the
                  cut and {checklist.heldBack > 1 ? 'remain' : 'remains'} in the feed on the right. The list is
                  capped so it stays a plan rather than a backlog.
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
            {feed.map(f => <FindingRow key={f.id + f.priority} finding={f} currency={currency} />)}
          </div>
        ) : (
          <div className="empty">No {severity === 'all' ? '' : `${severity} `}findings in this slice.</div>
        )}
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
