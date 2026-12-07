import { useEffect, useState } from 'react';
import {
  fetchReconciliation,
  patchInputs,
  confirmConversion,
  previewUrl,
  type ReconciliationDetail,
  type DocumentLine,
  type CorrectionChange,
} from '../services/api';
import { SnapshotView, ErrorBox } from './SnapshotView';

/**
 * Input review workspace: original document preview, per-line field
 * corrections with change history, and packaging conversion confirmation.
 * Implements TODO §2.3/2.4 (contract §3 input_changes + supplier_product_aliases).
 */

type Role = 'po' | 'do' | 'invoice';
const ROLES: Role[] = ['po', 'do', 'invoice'];
const FIELDS = ['quantity', 'unitPrice', 'netAmount', 'unit', 'rawName'] as const;

export function InputReviewWorkspace({ reconciliationId, onInputChanged }: { reconciliationId: string; onInputChanged: () => void }) {
  const [detail, setDetail] = useState<ReconciliationDetail | null>(null);
  const [activeRole, setActiveRole] = useState<Role>('invoice');
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [conv, setConv] = useState({ productKey: '', fromUnit: 'CTN', toUnit: 'BTL', numerator: '12', denominator: '1' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = async () => {
    try {
      setDetail(await fetchReconciliation(reconciliationId));
    } catch (e) {
      setError((e as Error).message);
    }
  };
  useEffect(() => {
    let active = true;
    fetchReconciliation(reconciliationId)
      .then((result) => { if (active) setDetail(result); })
      .catch((err: Error) => { if (active) setError(err.message); });
    return () => { active = false; };
  }, [reconciliationId]);
  if (!detail) return error ? <ErrorBox message={error} /> : <p className="muted">Loading input review…</p>;

  const linesOf = (role: Role): DocumentLine[] => detail.input?.[`${role}Lines` as 'poLines' | 'doLines' | 'invoiceLines'] ?? [];

  const applyCorrections = async () => {
    setBusy(true); setError(null); setNotice(null);
    const changes: CorrectionChange[] = Object.entries(edits)
      .map(([key, value]) => {
        const [role, ln, field] = key.split('|') as [Role, string, CorrectionChange['field']];
        return { role, lineNumber: Number(ln), field, value: value || null, reason: 'manual correction from input review' };
      });
    if (changes.length === 0) { setError('No edits to save.'); setBusy(false); return; }
    try {
      const res = await patchInputs(reconciliationId, { expectedRevision: detail.revision, changedBy: 'finance-demo-user', changes });
      onInputChanged();
      setEdits({});
      setNotice(`Saved ${res.snapshot ? 'and re-matched' : ''} — input version v${res.inputVersion}, revision r${res.revision}. Original values preserved in change history.`);
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const submitConversion = async () => {
    setBusy(true); setError(null); setNotice(null);
    try {
      await confirmConversion(reconciliationId, { ...conv, expectedRevision: detail.revision, confirmedBy: 'finance-demo-user' });
      onInputChanged();
      setNotice(`Conversion confirmed: 1 ${conv.fromUnit} = ${conv.numerator}/${conv.denominator} ${conv.toUnit}. Lines re-matched.`);
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const editKey = (role: Role, ln: number, field: string) => `${role}|${ln}|${field}`;

  return (
    <div style={{ marginTop: '1.5rem' }}>
      <h2>Input Review — Document Agent results</h2>

      {/* Original document preview + evidence */}
      <div style={{ margin: '0.75rem 0', display: 'flex', gap: '0.5rem' }}>
        {ROLES.map((r) => (
          <a key={r} className="button-link" href={previewUrl(reconciliationId, r)} target="_blank" rel="noreferrer">
            Open {r.toUpperCase()} original
          </a>
        ))}
      </div>

      {ROLES.map((role) => {
        const lines = linesOf(role);
        const evidence = detail.lineEvidence?.[role] ?? [];
        if (lines.length === 0) return null;
        return (
          <div key={role} style={{ marginBottom: '1rem' }}>
            <h3 style={{ fontSize: '0.9rem' }}>{role.toUpperCase()} lines</h3>
            <table>
              <thead><tr><th>#</th><th>Product</th><th>Qty</th><th>Unit</th><th>Unit price</th><th>Net</th><th>Source (page)</th><th>Correct</th></tr></thead>
              <tbody>
                {lines.map((l) => {
                  const ev = evidence.find((e) => e.lineNumber === l.lineNumber);
                  return (
                    <tr key={l.lineNumber}>
                      <td>{l.lineNumber}</td>
                      <td>{l.rawName}</td>
                      <td>{l.quantity ?? '—'}</td>
                      <td>{l.unit ?? '—'}</td>
                      <td>{l.unitPrice ?? '—'}</td>
                      <td>{l.netAmount ?? '—'}</td>
                      <td className="muted" style={{ maxWidth: 220 }}>{ev ? `p${ev.sourcePage}: ${ev.sourceText.slice(0, 60)}` : '—'}</td>
                      <td>
                        <select
                          value=""
                          onChange={(e) => {
                            const field = e.target.value as CorrectionChange['field'];
                            if (!field) return;
                            const current = String((l as unknown as Record<string, string | null>)[field] ?? '');
                            const v = window.prompt(`New ${field} for ${role}#${l.lineNumber} (current: ${current || 'empty'})`);
                            if (v !== null) setEdits((prev) => ({ ...prev, [editKey(role, l.lineNumber, field)]: v }));
                          }}
                        >
                          <option value="">edit…</option>
                          {FIELDS.map((f) => <option key={f} value={f}>{f}</option>)}
                        </select>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        );
      })}

      {Object.keys(edits).length > 0 && (
        <div style={{ margin: '0.75rem 0' }}>
          <strong style={{ fontSize: '0.85rem' }}>Pending corrections:</strong>
          <ul style={{ fontSize: '0.8rem' }}>
            {Object.entries(edits).map(([k, v]) => (
              <li key={k}>
                {k.replaceAll('|', ' · ')} → "{v || '(empty)'}"{' '}
                <button className="secondary" style={{ padding: '0.1rem 0.5rem', fontSize: '0.7rem' }} onClick={() => setEdits((prev) => { const n = { ...prev }; delete n[k]; return n; })}>remove</button>
              </li>
            ))}
          </ul>
          <button onClick={applyCorrections} disabled={busy}>Save corrections &amp; re-match</button>
        </div>
      )}

      {/* Packaging conversion confirmation */}
      <div style={{ margin: '1rem 0', padding: '0.75rem', background: '#f2f6fa', borderRadius: 8 }}>
        <strong style={{ fontSize: '0.85rem' }}>Confirm packaging conversion</strong>
        <div style={{ display: 'flex', gap: '0.4rem', alignItems: 'center', flexWrap: 'wrap', marginTop: '0.5rem' }}>
          <input placeholder="Product key (exact line name)" value={conv.productKey} onChange={(e) => setConv({ ...conv, productKey: e.target.value })} style={{ flex: 2, minWidth: 200, padding: '0.35rem 0.5rem', borderRadius: 6, border: '1px solid #c3d2e0' }} />
          <span style={{ fontSize: '0.8rem' }}>1</span>
          <input value={conv.fromUnit} onChange={(e) => setConv({ ...conv, fromUnit: e.target.value })} style={{ width: 60, padding: '0.35rem', borderRadius: 6, border: '1px solid #c3d2e0' }} />
          <span style={{ fontSize: '0.8rem' }}>=</span>
          <input value={conv.numerator} onChange={(e) => setConv({ ...conv, numerator: e.target.value })} style={{ width: 60, padding: '0.35rem', borderRadius: 6, border: '1px solid #c3d2e0' }} />
          <span style={{ fontSize: '0.8rem' }}>/</span>
          <input value={conv.denominator} onChange={(e) => setConv({ ...conv, denominator: e.target.value })} style={{ width: 60, padding: '0.35rem', borderRadius: 6, border: '1px solid #c3d2e0' }} />
          <input value={conv.toUnit} onChange={(e) => setConv({ ...conv, toUnit: e.target.value })} style={{ width: 60, padding: '0.35rem', borderRadius: 6, border: '1px solid #c3d2e0' }} />
          <button onClick={submitConversion} disabled={busy || !conv.productKey}>Confirm</button>
        </div>
        <p className="muted" style={{ marginTop: '0.4rem' }}>Example: product "Cooking Oil 5L", 1 CTN = 12/1 BTL. Denominator must be &gt; 0 (contract §3).</p>
      </div>

      {/* Change history */}
      {detail.inputChanges && detail.inputChanges.length > 0 && (
        <>
          <h3 style={{ fontSize: '0.9rem' }}>Field correction history (originals preserved)</h3>
          <table>
            <thead><tr><th>When</th><th>By</th><th>Line</th><th>Field</th><th>Old</th><th>New</th><th>Reason</th></tr></thead>
            <tbody>
              {detail.inputChanges.map((c, i) => (
                <tr key={i}>
                  <td className="muted">{new Date(c.at).toLocaleTimeString()}</td>
                  <td>{c.changedBy}</td>
                  <td>{c.role.toUpperCase()} #{c.lineNumber}</td>
                  <td>{c.field}</td>
                  <td>{c.oldValue ?? '(empty)'}</td>
                  <td>{c.newValue}</td>
                  <td className="muted">{c.reason ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      {/* Confirmed conversions */}
      {detail.conversions && Object.keys(detail.conversions).length > 0 && (
        <p className="muted" style={{ marginTop: '0.5rem' }}>
          Confirmed conversions:{' '}
          {Object.entries(detail.conversions).map(([k, c]) => `${k}: 1 ${c.fromUnit} = ${c.numerator}/${c.denominator} ${c.toUnit}`).join('; ')}
        </p>
      )}

      {notice && <p className="badge ok" style={{ marginTop: '0.5rem', display: 'inline-block' }}>{notice}</p>}
      {error && <div style={{ marginTop: '0.5rem' }}><ErrorBox message={error} /></div>}

      {detail.snapshot && <SnapshotView snapshot={detail.snapshot} ruleVersion={detail.ruleVersion ?? undefined} />}
    </div>
  );
}

