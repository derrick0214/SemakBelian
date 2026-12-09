import { useRef, useState } from 'react';
import { fetchReconciliation, runAudit, uploadDocuments, type DocumentLine, type DocumentRole, type ReconciliationDetail } from '../services/api';
import { ErrorBox, money, positive, ROLE_NAMES, ROLE_SHORT } from '../ui';
import { useActor } from '../session';
import './pages.css';

/**
 * Document Agent: upload a purchase's documents, see what was read, then hand it to the Audit Agent.
 * Three steps: upload, read and check, done.
 */

const ROLE_ORDER: DocumentRole[] = ['po', 'do', 'do2', 'do3', 'invoice', 'return', 'credit'];
const STEPS = ['Upload documents', 'Read and check', 'Done'];

/** A first guess at what a file is, from its name. The person can change it. */
function guessRole(name: string, taken: DocumentRole[]): DocumentRole | '' {
  const n = name.toLowerCase().replace(/[^a-z0-9]+/g, ' ');
  const has = (...words: string[]) => words.some((w) => new RegExp(`(^| )${w}`).test(n));
  const free = (role: DocumentRole) => !taken.includes(role);
  if (has('cn', 'credit')) return free('credit') ? 'credit' : '';
  if (has('rn', 'grn', 'return')) return free('return') ? 'return' : '';
  if (has('inv', 'invoice', 'invois', 'bill')) return free('invoice') ? 'invoice' : '';
  if (has('do', 'delivery', 'penghantaran')) return (['do', 'do2', 'do3'] as DocumentRole[]).find(free) ?? '';
  if (has('po', 'purchase', 'pesanan')) return free('po') ? 'po' : '';
  return '';
}

const SOURCE: Record<string, string> = { pdf_text: 'PDF text', ocr: 'OCR', ai_vision: 'ILMU vision', manual_review: 'Not readable' };

function Steps({ at }: { at: number }) {
  return (
    <ol className="stepper" aria-label="Progress">
      {STEPS.map((label, i) => (
        <li key={label} className={i < at ? 'done' : i === at ? 'now' : ''} aria-current={i === at ? 'step' : undefined}>
          <span className="n">{i < at ? '✓' : i + 1}</span>{label}
        </li>
      ))}
    </ol>
  );
}

const total = (lines: DocumentLine[] | undefined) => {
  const sen = (lines ?? []).reduce((t, l) => t + (l.netAmount ? Math.round(Number(l.netAmount) * 100) : 0), 0);
  return sen ? (sen / 100).toFixed(2) : null;
};

/** What the Document Agent read from each file. */
function Preview({ detail }: { detail: ReconciliationDetail | null }) {
  if (!detail) {
    return <p className="preview-empty">The documents' numbers, dates, lines and totals appear here once they are read.</p>;
  }
  const ext = detail.extraction as Record<string, { documentNumber: string | null; documentDate?: string | null; lineCount: number; source?: string; needsManualReview: boolean; missingFields: string[]; error?: string } | undefined>;
  const roles = ROLE_ORDER.filter((r) => ext[r]);
  return (
    <table className="preview">
      <thead><tr><th>Document</th><th>Number</th><th>Date</th><th className="num">Lines</th><th className="num">Total</th><th>Read from</th></tr></thead>
      <tbody>
        {roles.map((role) => {
          const e = ext[role]!;
          const lines = detail.input?.[`${role}Lines` as 'poLines'];
          const check = e.error || e.needsManualReview;
          return (
            <tr key={role}>
              <td><span className={`doc ${role}`}>{ROLE_SHORT[role]}</span> {ROLE_NAMES[role]}</td>
              <td className="typed">{e.documentNumber ?? <span className="red">Not found</span>}</td>
              <td>{e.documentDate ?? '—'}</td>
              <td className="num">{e.lineCount}</td>
              <td className="num">{['do', 'do2', 'do3', 'return'].includes(role) ? '—' : total(lines) ? money(total(lines)) : '—'}</td>
              <td>{SOURCE[e.source ?? ''] ?? '—'}{check && <span className="badge warn" title={e.error ?? e.missingFields.join(', ')}>Check</span>}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

export function CheckDelivery({ persistent, go }: { persistent: boolean; go: (path: string) => void }) {
  const actor = useActor();
  const own = actor.branches;
  const input = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<Array<{ file: File; role: DocumentRole | '' }>>([]);
  const [branchId, setBranchId] = useState(own?.length === 1 ? own[0] : '');
  const [supplierId, setSupplierId] = useState('');
  const [over, setOver] = useState(false);
  const [step, setStep] = useState(0);
  const [detail, setDetail] = useState<ReconciliationDetail | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const add = (list: FileList | null) => {
    if (!list) return;
    // Copy now: the input is cleared right after, which empties a live FileList before React reads it.
    const picked = Array.from(list);
    setFiles((prev) => {
      const next = [...prev];
      for (const file of picked) next.push({ file, role: guessRole(file.name, next.map((f) => f.role).filter(Boolean) as DocumentRole[]) });
      return next;
    });
  };
  const roles = files.map((f) => f.role);
  const missing = (['po', 'do', 'invoice'] as const).filter((r) => !roles.includes(r));
  const repeated = roles.filter((r, i) => r && roles.indexOf(r) !== i);
  const unassigned = roles.filter((r) => !r).length;
  const needsCodes = (persistent && (!branchId.trim() || !supplierId.trim())) || (Boolean(own) && !branchId);
  const problem = !files.length ? 'Add the purchase order, the signed delivery order and the invoice.'
    : unassigned ? `Choose what ${unassigned === 1 ? 'one file is' : `${unassigned} files are`}.`
    : repeated.length ? `There are two files marked ${ROLE_NAMES[repeated[0] as DocumentRole]}.`
    : missing.length ? `Add the ${missing.map((r) => ROLE_NAMES[r].toLowerCase()).join(' and ')}.`
    : needsCodes ? 'Enter the branch and supplier.' : '';

  const read = async () => {
    setBusy(true); setError('');
    try {
      const byRole = Object.fromEntries(files.map((f) => [f.role, f.file])) as Partial<Record<DocumentRole, File>>;
      const res = await uploadDocuments(byRole, { branchId: branchId.trim(), supplierId: supplierId.trim() });
      setDetail(await fetchReconciliation(res.reconciliationId));
      setStep(1);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  const audit = async () => {
    if (!detail) return;
    setBusy(true); setError('');
    try { await runAudit(detail.id); setDetail(await fetchReconciliation(detail.id)); setStep(2); }
    catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  const restart = () => { setFiles([]); setDetail(null); setStep(0); setError(''); };

  const s = detail?.snapshot;
  return (
    <>
      <h1>Document Agent</h1>
      <p className="lede">Upload the purchase order, the signed delivery order and the supplier's invoice for one purchase. The agent reads each one; you check what it read before the Audit Agent compares them.</p>
      <Steps at={step} />

      <div className="doc-agent">
        <section className="intake">
          {step === 0 ? (
            <>
              <div className="fields">
                {own ? (
                  <label className="field">Branch<select value={branchId} onChange={(e) => setBranchId(e.target.value)} aria-label="Branch">
                    {own.length > 1 && <option value="">Choose your branch</option>}
                    {own.map((b) => <option key={b} value={b}>{b}</option>)}
                  </select></label>
                ) : <label className="field"><span>Branch{!persistent && <span className="opt"> (optional in the demo)</span>}</span><input value={branchId} onChange={(e) => setBranchId(e.target.value)} maxLength={80} placeholder="Subang" /></label>}
                <label className="field"><span>Supplier{!persistent && <span className="opt"> (optional in the demo)</span>}</span><input value={supplierId} onChange={(e) => setSupplierId(e.target.value)} maxLength={80} placeholder="ABC Supplies" /></label>
              </div>
              <div className={`dropzone${over ? ' over' : ''}`} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
                onDrop={(e) => { e.preventDefault(); setOver(false); add(e.dataTransfer.files); }}>
                <svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M7 17.5h-.5a4 4 0 0 1-.6-7.96A5.5 5.5 0 0 1 16.6 8a4.5 4.5 0 0 1 .9 8.9" /><path d="M12 20.5v-9M8.5 14.5 12 11l3.5 3.5" /></svg>
                <b>Drop the documents here</b>
                <span>PDF, JPG or PNG up to 10 MB each. A phone photo works.</span>
                <button className="btn plain" onClick={() => input.current?.click()}>Choose files</button>
                <input ref={input} type="file" multiple accept="application/pdf,image/jpeg,image/png" hidden aria-label="Choose files" onChange={(e) => { add(e.target.files); e.target.value = ''; }} />
              </div>
              {files.length > 0 && (
                <ul className="file-list">
                  {files.map((f, i) => (
                    <li key={i}>
                      <span className={`sheet ${f.role || 'none'}`} aria-hidden="true" />
                      <span className="name"><b title={f.file.name}>{f.file.name}</b><small>{f.file.type.startsWith('image/') ? 'Photo' : 'PDF'}, {Math.max(1, Math.round(f.file.size / 1024))} KB</small></span>
                      <select value={f.role} aria-label={`What ${f.file.name} is`} onChange={(e) => setFiles((p) => p.map((x, j) => (j === i ? { ...x, role: e.target.value as DocumentRole | '' } : x)))}>
                        <option value="">What is this?</option>
                        {ROLE_ORDER.map((r) => <option key={r} value={r}>{ROLE_NAMES[r]}</option>)}
                      </select>
                      <button className="linkish" aria-label={`Remove ${f.file.name}`} onClick={() => setFiles((p) => p.filter((_, j) => j !== i))}>Remove</button>
                    </li>
                  ))}
                </ul>
              )}
              <p className="soft small extra-hint">Delivered in several trips, sent goods back, or got a credit note? Add those files too and mark them.</p>
            </>
          ) : (
            <div className="read-summary">
              <h2>{step === 1 ? 'Check what was read' : 'Done'}</h2>
              {step === 1 && <p className="soft">Compare the numbers and totals with your paper copies. Anything marked Check could not be read with certainty; you can correct lines on the Audit Agent page.</p>}
              {step === 2 && s && (
                <div className={`result ${positive(s.netDifference) ? 'over' : 'even'}`}>
                  <span>{positive(s.netDifference) ? 'To query' : 'Difference'}</span>
                  <b>{money(s.netDifference)}</b>
                  <p>{positive(s.netDifference) ? `The invoice asks for more than the PO and signed DO support. The Audit Agent found ${s.findings.length} ${s.findings.length === 1 ? 'difference' : 'differences'}.`
                    : s.findings.length ? 'The invoice needs a look before payment.' : 'The invoice matches what was ordered and received.'}</p>
                </div>
              )}
            </div>
          )}
        </section>

        <section className="preview-col">
          <h2>What was read</h2>
          <Preview detail={detail} />
        </section>
      </div>

      {error && <div style={{ marginTop: 14 }}><ErrorBox message={error} /></div>}
      <div className="step-actions">
        {step === 0 && <><span className="soft small">{busy ? 'Reading the documents. Scans and photos take a few seconds.' : problem || 'Ready to read.'}</span>
          <button className="btn" disabled={busy || Boolean(problem)} onClick={read}>{busy ? 'Reading…' : 'Read the documents'}</button></>}
        {step === 1 && <><button className="btn plain" disabled={busy} onClick={() => go('/audit')}>Not now</button>
          <span className="soft small">{busy ? 'Matching every line…' : 'Not now keeps it in the Audit Agent’s list.'}</span>
          <button className="btn" disabled={busy} onClick={audit}>{busy ? 'Checking…' : 'Confirm and run the audit'}</button></>}
        {step === 2 && detail && <><button className="btn plain" onClick={restart}>Check another delivery</button>
          <button className="btn" onClick={() => go('/r/' + detail.id)}>Open the Audit Agent's findings</button></>}
      </div>
    </>
  );
}
