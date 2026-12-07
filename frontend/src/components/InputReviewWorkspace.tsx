import { useEffect, useState } from 'react';
import {
  fetchReconciliation,
  patchInputs,
  confirmConversion,
  previewUrl,
  suggestPairings,
  type PairingSuggestion,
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

export function InputReviewWorkspace({ reconciliationId, aiPairing = false, onInputChanged }: { reconciliationId: string; aiPairing?: boolean; onInputChanged: () => void }) {
  const [detail, setDetail] = useState<ReconciliationDetail | null>(null);
  const [activeRole, setActiveRole] = useState<Role>('invoice');
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [conv, setConv] = useState({ productKey: '', fromUnit: 'CTN', toUnit: 'BTL', numerator: '12', denominator: '1' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pairing, setPairing] = useState<{ model: string; unmatchedLines: number; suggestions: PairingSuggestion[]; revision: number } | null>(null);
  const [chosen, setChosen] = useState<Set<string>>(new Set());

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

  const pairKey = (s: PairingSuggestion) => `${s.role}|${s.lineNumber}`;

  const askPairings = async () => {
    setBusy(true); setError(null); setNotice(null); setPairing(null);
    try {
      const result = await suggestPairings(reconciliationId);
      setPairing(result);
      // Pre-select only high-confidence suggestions; finance still has to press Apply.
      setChosen(new Set(result.suggestions.filter((s) => s.confidence === 'high').map(pairKey)));
      if (result.suggestions.length === 0) setNotice(result.unmatchedLines ? 'ILMU found no PO line for the unmatched lines. Pair them by hand if needed.' : 'Every line already matches a PO line.');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const applyPairings = async () => {
    if (!pairing) return;
    const picked = pairing.suggestions.filter((s) => chosen.has(pairKey(s)));
    if (picked.length === 0) { setError('Select at least one pairing.'); return; }
    setBusy(true); setError(null); setNotice(null);
    try {
      const res = await patchInputs(reconciliationId, {
        expectedRevision: detail.revision, changedBy: 'finance-demo-user',
        changes: picked.map((s) => ({ role: s.role, lineNumber: s.lineNumber, field: 'productId' as const, value: s.productKey,
          reason: `ILMU ${pairing.model} pairing (${s.confidence}) confirmed: ${s.reason}`.slice(0, 200) })),
      });
      onInputChanged();
      setPairing(null);
      setNotice(`Applied ${picked.length} pairing(s) and re-matched — revision r${res.revision}. Supplier names are kept; the change history records each pairing.`);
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

      {/* AI product pairing (Document Agent → ILMU) */}
      {aiPairing && detail.status !== 'approved' && (
        <div style={{ margin: '1rem 0', padding: '0.75rem', background: '#eef7f1', borderRadius: 8 }}>
          <strong style={{ fontSize: '0.85rem' }}>AI product pairing (ILMU)</strong>
          <p className="muted" style={{ margin: '0.3rem 0 0.5rem' }}>
            For lines the supplier names differently from the PO, e.g. "Minyak Masak 5L" for "Cooking Oil 5L". Only names, quantities and units are sent, never prices. Nothing changes until you apply.
          </p>
          <button className="secondary" onClick={askPairings} disabled={busy}>{busy && !pairing ? 'Asking ILMU…' : 'Suggest pairings'}</button>
          {pairing && pairing.suggestions.length > 0 && (
            <>
              <table style={{ marginTop: '0.6rem' }}>
                <thead><tr><th></th><th>Line</th><th>Supplier name</th><th>PO line</th><th>Confidence</th><th>Reason</th></tr></thead>
                <tbody>
                  {pairing.suggestions.map((s) => (
                    <tr key={pairKey(s)}>
                      <td><input type="checkbox" aria-label={`Apply pairing for ${s.rawName}`} checked={chosen.has(pairKey(s))} onChange={(e) => setChosen((prev) => {
                        const next = new Set(prev); if (e.target.checked) next.add(pairKey(s)); else next.delete(pairKey(s)); return next;
                      })} /></td>
                      <td>{s.role.toUpperCase()} #{s.lineNumber}</td>
                      <td>{s.rawName}</td>
                      <td>#{s.poLineNumber} {s.poRawName}{s.unitDiffers && <span className="badge warn" style={{ marginLeft: 6 }}>unit differs</span>}</td>
                      <td><span className={`badge ${s.confidence === 'high' ? 'ok' : 'warn'}`}>{s.confidence}</span></td>
                      <td className="muted">{s.reason}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <button onClick={applyPairings} disabled={busy || chosen.size === 0} style={{ marginTop: '0.5rem' }}>Apply selected pairings &amp; re-match</button>
              <span className="muted" style={{ marginLeft: '0.5rem', fontSize: '0.8rem' }}>Suggested by {pairing.model}. Check each one; amounts are still calculated by the rule engine.</span>
            </>
          )}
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

