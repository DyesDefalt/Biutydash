/**
 * How a finding is shown.
 *
 * The same row is used on Overview and on Insights so that "needs attention"
 * and the alert feed can never disagree about what a finding says. Every row
 * can show the numbers it was derived from: a monitoring console that asserts
 * "underpacing" without showing the two figures is asking to be trusted rather
 * than read.
 */

import { useState } from 'react';
import { Severity, Evidence } from './ui.jsx';
import { fmtCurrencyCompact } from '../lib/metrics.js';

export function FindingRow({ finding, currency = 'Rp', defaultOpen = false }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className={`finding finding-${finding.severity}`}>
      <div className="finding-head">
        <span className="finding-rank num">{finding.priority}</span>
        <div className="finding-body">
          <div className="finding-title">{finding.title}</div>
          <div className="finding-why">{finding.why}</div>
          <div className="finding-meta">
            <Severity level={finding.severity} />
            <span className="tag">{finding.kind.replace(/_/g, ' ')}</span>
            <span className="tag">{finding.scope?.platform}</span>
            <span className="tag">{finding.scope?.campaign_group}</span>
            {finding.moneyAtRisk > 0 ? (
              <span className="tag tag-money">
                {fmtCurrencyCompact(finding.moneyAtRisk, currency)} at stake
              </span>
            ) : null}
          </div>
        </div>
        <button type="button" className="ghost" aria-expanded={open}
                onClick={() => setOpen(o => !o)}>
          {open ? 'Hide evidence' : 'Evidence'}
        </button>
      </div>
      {finding.action ? <div className="finding-action"><b>Do:</b> {finding.action}</div> : null}
      {open ? <Evidence evidence={finding.evidence} formats={finding.formats} currency={currency} /> : null}
    </div>
  );
}

/**
 * A checklist item. `done` is local to the browser and deliberately not part of
 * the data contract: nothing here writes back to a platform, and a tick that
 * looked like it had been shared with the team would be a lie.
 */
export function ChecklistItem({ finding, done, onToggle, currency = 'Rp' }) {
  return (
    <li className={`check ${done ? 'is-done' : ''}`}>
      <label>
        <input type="checkbox" checked={done} onChange={onToggle} />
        <span className="check-body">
          <span className="check-title">{finding.title}</span>
          <span className="check-action">{finding.action}</span>
          <span className="finding-meta">
            <Severity level={finding.severity} />
            <span className="tag">{finding.scope?.campaign_name}</span>
            {finding.moneyAtRisk > 0 ? (
              <span className="tag tag-money">{fmtCurrencyCompact(finding.moneyAtRisk, currency)}</span>
            ) : null}
          </span>
        </span>
      </label>
    </li>
  );
}
