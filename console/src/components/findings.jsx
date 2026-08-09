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
import { fmtCurrencyCompact, fmtCurrency, fmtPercent } from '../lib/metrics.js';

/**
 * The named cause, when the numbers support naming one.
 *
 * An alert that says cost per result is 26% over target tells someone there is a
 * problem; it does not tell them what to touch. This names the segment carrying
 * the overrun, and shows the two numbers that make it the culprit — how much of
 * the spend it holds, and how far over target it runs. When no single segment
 * carries enough of the overrun to be an explanation, nothing is shown, because
 * a confident guess is exactly what this console is trying not to be.
 */
function RootCause({ cause, currency }) {
  if (!cause) return null;
  return (
    <div className="cause">
      <b>Why:</b>{' '}
      <strong>{cause.dimension} = {cause.segment}</strong> carries{' '}
      {fmtPercent(cause.share, 0)} of the overrun — {fmtPercent(cause.spendShare, 0)} of spend at{' '}
      {fmtCurrency(cause.cpr, currency)} against a {fmtCurrency(cause.target, currency)} target.
    </div>
  );
}

export function FindingRow({ finding, currency = 'Rp', defaultOpen = false, cause = null,
                             onSnooze = null, snoozedUntil = null }) {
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
            {finding.provisional ? (
              <span className="tag tag-prov" title="This rests on a figure the platform has not finished reporting">
                provisional
              </span>
            ) : null}
            {snoozedUntil ? <span className="tag">snoozed to {snoozedUntil}</span> : null}
          </div>
        </div>
        <div className="finding-tools">
          <button type="button" className="ghost" aria-expanded={open}
                  onClick={() => setOpen(o => !o)}>
            {open ? 'Hide evidence' : 'Evidence'}
          </button>
          {onSnooze ? (
            <button type="button" className="ghost" onClick={() => onSnooze(finding)}>
              {snoozedUntil ? 'Unsnooze' : 'Snooze 3d'}
            </button>
          ) : null}
        </div>
      </div>
      <RootCause cause={cause} currency={currency} />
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
export function ChecklistItem({ finding, done, onToggle, currency = 'Rp', cause = null }) {
  return (
    <li className={`check ${done ? 'is-done' : ''}`}>
      <label>
        <input type="checkbox" checked={done} onChange={onToggle} />
        <span className="check-body">
          <span className="check-title">{finding.title}</span>
          <span className="check-action">{finding.action}</span>
          {cause ? (
            <span className="check-cause">
              Start with <strong>{cause.dimension} = {cause.segment}</strong> — {fmtPercent(cause.share, 0)} of the overrun.
            </span>
          ) : null}
          <span className="finding-meta">
            <Severity level={finding.severity} />
            <span className="tag">{finding.scope?.campaign_name}</span>
            {finding.moneyAtRisk > 0 ? (
              <span className="tag tag-money">{fmtCurrencyCompact(finding.moneyAtRisk, currency)}</span>
            ) : null}
            {finding.provisional ? <span className="tag tag-prov">provisional</span> : null}
          </span>
        </span>
      </label>
    </li>
  );
}
