import { useState } from 'react';
import {
  exportCsvUrl,
  runAudit,
  submitReview,
  type AuditResponse,
  type InvestigatedFinding,
} from '../services/api';
import { SnapshotView, ErrorBox } from './SnapshotView';
import { AuditNarrativePanel } from './AiPanels';

const FINDING_STATUSES = ['confirmed', 'needs_information', 'explained', 'hold'] as const;

export function AuditWorkspace({
  reconciliationId,
  aiNarrative = false,
  onAudited,
  onResolved,
}: {
  reconciliationId: string;
  aiNarrative?: boolean;
  onAudited?: () => void;
  onResolved?: (status: string) => void;
}) {
  const [audit, setAudit] = useState<AuditResponse | null>(null);
  const [decisions, setDecisions] = useState<Record<string, string>>({});
  const [reviewer, setReviewer] = useState('finance-demo-user');
  const [note, setNote] = useState('');
  const [receiptConfirmed, setReceiptConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [finalStatus, setFinalStatus] = useState<string | null>(null);

  const startAudit = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await runAudit(reconciliationId);
      setAudit(res);
      setDecisions({});
      setReceiptConfirmed(false);
      setFinalStatus(null);
      onAudited?.();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const keyOf = (f: InvestigatedFinding) => `${f.type}:${f.productKey}`;
  const canApprove = Boolean(audit?.snapshot.comparableLineCount && !audit.snapshot.unmatchedLines.length &&
    receiptConfirmed && reviewer.trim() && audit.findings.every((f) =>
      !['MISSING_DELIVERY_EVIDENCE', 'UNIT_MISMATCH', 'CALCULATION_MISMATCH'].includes(f.type) &&
      decisions[keyOf(f)] === 'explained' && note.trim(),
    ));

  const submit = async (decision: 'approve' | 'hold') => {
    if (!audit) return;
    setBusy(true);
    setError(null);
    try {
      const res = await submitReview(reconciliationId, {
        auditRunId: audit.auditRunId,
        expectedRevision: audit.revision,
        decision,
        reviewedBy: reviewer,
        receiptConfirmed,
        note: note || undefined,
        findingDecisions: audit.findings.map((f) => ({
          productKey: f.productKey,
          type: f.type,
          status: decisions[keyOf(f)] ?? 'hold',
          note: decisions[keyOf(f)] === 'explained' ? note.trim() : undefined,
        })),
      });
      setFinalStatus(res.status);
      onResolved?.(res.status);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (finalStatus) {
    return (
      <div style={{ marginTop: '1.5rem' }}>
        <p>
          <strong>{reconciliationId}</strong> — final status <span className={`badge ${finalStatus === 'approved' ? 'ok' : 'warn'}`}>{finalStatus}</span>
        </p>
        <a className="secondary button-link" href={exportCsvUrl(reconciliationId)}>Download CSV report</a>
      </div>
    );
  }

  return (
    <div style={{ marginTop: '1.5rem' }}>
      <button onClick={startAudit} disabled={busy}>
        {busy ? 'Running…' : 'Run Audit Agent'}
      </button>

      {error && <div style={{ marginTop: '1rem' }}><ErrorBox message={error} /></div>}

      {audit && (
        <>
          <h2 style={{ margin: '1rem 0 0.5rem' }}>Audit Agent Findings</h2>
          {audit.findings.length === 0 && (
            <p><span className="badge ok">CLEAN</span> No findings. Ready for approval.</p>
          )}
          {audit.findings.map((f) => {
            const key = keyOf(f);
            return (
              <div key={key} className="finding">
                <span className="badge danger">{f.type.replaceAll('_', ' ')}</span>{' '}
                <strong>{f.productKey}</strong> — <span className="amount">RM{f.amount}</span>
                <div className="desc">{f.description}</div>
                <div className="desc" style={{ marginTop: '0.4rem' }}><strong>Recommendation:</strong> {f.recommendation}</div>
                <div style={{ margin: '0.5rem 0' }}>
                  {f.investigation.map((s, i) => (
                    <div key={i} className="muted">• {s.tool} — {s.result}{s.inconclusive ? ' (inconclusive)' : ''}</div>
                  ))}
                </div>
                <label style={{ fontSize: '0.8rem' }}>
                  Decision:{' '}
                  <select
                    value={decisions[key] ?? ''}
                    onChange={(e) => setDecisions((prev) => ({ ...prev, [key]: e.target.value }))}
                  >
                    <option value="">— select —</option>
                    {FINDING_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
                  </select>
                </label>
              </div>
            );
          })}

          {audit.blockers.length > 0 && (
            <div style={{ margin: '0.75rem 0' }}>
              <strong style={{ fontSize: '0.85rem' }}>Blockers:</strong>
              <ul style={{ fontSize: '0.8rem', color: '#b9770e' }}>
                {audit.blockers.map((b, i) => <li key={i}>{b}</li>)}
              </ul>
            </div>
          )}

          <SnapshotView snapshot={audit.snapshot} ruleVersion={audit.ruleVersion} />

          <div style={{ marginTop: '1rem', display: 'flex', gap: '0.6rem', alignItems: 'center', flexWrap: 'wrap' }}>
            <input
              placeholder="Reviewer"
              value={reviewer}
              onChange={(e) => setReviewer(e.target.value)}
              style={{ padding: '0.4rem 0.6rem', borderRadius: 6, border: '1px solid #c3d2e0' }}
            />
            <input
              placeholder="Note (optional)"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              style={{ flex: 1, minWidth: 180, padding: '0.4rem 0.6rem', borderRadius: 6, border: '1px solid #c3d2e0' }}
            />
            <label>
              <input type="checkbox" checked={receiptConfirmed} onChange={(event) => setReceiptConfirmed(event.target.checked)} />
              {' '}I verified the signed delivery order
            </label>
            <button onClick={() => submit('approve')} disabled={busy || !canApprove}>Approve</button>
            <button className="secondary" onClick={() => submit('hold')} disabled={busy}>Hold</button>
            <a className="button-link" href={exportCsvUrl(reconciliationId)}>CSV</a>
          </div>
          {aiNarrative && audit.findings.length > 0 && <AuditNarrativePanel reconciliationId={reconciliationId} auditRunId={audit.auditRunId} />}
          {audit.findings.length > 0 && (
            <p className="muted" style={{ marginTop: '0.5rem' }}>
              Explain each resolved finding and record the reason in the note. Hold the invoice while evidence is missing.
            </p>
          )}
        </>
      )}
    </div>
  );
}
