import { useCallback, useEffect, useState } from 'react';
import {
  draftAuditNarrative, exportCsvUrl, fetchReconciliation, previewUrl, retryExtraction, runAudit, submitReview,
  EXTRA_ROLES, type AiLanguage, type AuditNarrativeResponse, type DocumentLine, type DocumentRole, type InvestigatedFinding, type ReconciliationDetail,
} from '../services/api';
import { InputReviewWorkspace } from '../components/InputReviewWorkspace';
import { canDecide, namedByAccount, useActor } from '../session';
import { ErrorBox, FINDING_TITLES, money, positive, ROLE_NAMES, ROLE_SHORT, Status } from '../ui';
import './pages.css';

const ROLES: DocumentRole[] = ['po', 'do', 'invoice'];
const keyOf = (line: DocumentLine & { supplierSku?: string | null; productId?: string | null }) => line.productId ?? line.supplierSku ?? line.rawName.trim();
const HARD = ['MISSING_DELIVERY_EVIDENCE', 'UNIT_MISMATCH', 'CALCULATION_MISMATCH'];
const findingKey = (f: { type: string; productKey: string }) => `${f.type}|${f.productKey}`;

/** Rows by product, so each product reads straight across the three copies. */
function rows(detail: ReconciliationDetail) {
  const order: string[] = [];
  const byKey = new Map<string, Partial<Record<DocumentRole, DocumentLine>>>();
  for (const role of ROLES) {
    for (const line of detail.input?.[`${role}Lines`] ?? []) {
      const key = keyOf(line);
      if (!byKey.has(key)) { byKey.set(key, {}); order.push(key); }
      byKey.get(key)![role] ??= line;
    }
  }
  return order.map((key) => ({ key, lines: byKey.get(key)! }));
}

/** Which figures the audit questions, per product and copy. */
function marks(detail: ReconciliationDetail) {
  const bad = new Set<string>();
  for (const f of detail.snapshot?.findings ?? []) {
    const k = f.productKey;
    if (f.type === 'QUANTITY_OVERBILLING') bad.add(`${k}|invoice|qty`);
    if (f.type === 'PRICE_MISMATCH') bad.add(`${k}|invoice|price`);
    if (f.type === 'UNAUTHORIZED_ITEM') { bad.add(`${k}|invoice|qty`); bad.add(`${k}|invoice|price`); }
    if (f.type === 'MISSING_DELIVERY_EVIDENCE') bad.add(`${k}|do|missing`);
    if (f.type === 'UNIT_MISMATCH') for (const r of ROLES) bad.add(`${k}|${r}|qty`);
    if (f.type === 'CALCULATION_MISMATCH') bad.add(`${k}|invoice|price`);
  }
  return bad;
}

function headline(d: ReconciliationDetail) {
  const s = d.snapshot;
  if (d.status === 'failed') return `A document from ${d.supplierId} could not be read`;
  if (!s) return `Delivery from ${d.supplierId}`;
  if (positive(s.netDifference)) return `${d.supplierId} has invoiced ${money(s.netDifference)} more than you ordered and received`;
  if (s.findings.length && s.creditTotal !== undefined && s.findings.every((f) => f.remainingAmount === '0.00')) return `${d.supplierId}'s credit note settles every difference on the invoice`;
  if (s.findings.length) return `${d.supplierId}'s invoice needs a check before payment`;
  return `${d.supplierId}'s invoice matches what you ordered and received`;
}

function Copies({ detail }: { detail: ReconciliationDetail }) {
  const all = rows(detail);
  const bad = marks(detail);
  const ext = detail.extraction as Record<string, { documentNumber: string | null; documentDate?: string | null } | undefined>;
  const totals: Partial<Record<DocumentRole, string | null>> = {
    po: detail.input ? sumLines(detail.input.poLines) : null, do: null, invoice: detail.snapshot?.invoiceTotal ?? null,
  };
  return (
    <div className="set">
      {ROLES.map((role) => (
        <article key={role} className={`copy paper ${role} typed`} aria-label={ROLE_NAMES[role]}>
          <h3>{ROLE_NAMES[role]}</h3>
          <div className="no">{ext[role]?.documentNumber ?? 'No number read'}</div>
          <div className="date">{ext[role]?.documentDate ?? ' '}</div>
          {all.map(({ key, lines }) => {
            const line = lines[role];
            if (!line) {
              return <div key={key} className={`ln absent${bad.has(`${key}|${role}|missing`) ? ' bad-row' : ''}`}><span>{key}</span><span className="qty">not on this copy</span></div>;
            }
            const qBad = bad.has(`${key}|${role}|qty`);
            const pBad = bad.has(`${key}|${role}|price`);
            return (
              <a key={key} className="ln" href={previewUrl(detail.id, role)} target="_blank" rel="noreferrer" title="Open the page this line was read from">
                <span title={line.rawName}>{line.rawName}</span>
                <span className={`qty${qBad ? ' bad' : ''}`}>{line.quantity ?? '?'} {line.unit ?? ''}</span>
                <span className="where">line {line.lineNumber}</span>
                {role !== 'do' && <span className={`price${pBad ? ' bad' : ''}`}>{money(line.unitPrice)}</span>}
              </a>
            );
          })}
          <div className="tot">
            {role === 'do'
              ? <><span>Signed on delivery</span>{ext.do && <span className="chop">RECEIVED</span>}</>
              : <><span>Total</span><b className={role === 'invoice' && positive(detail.snapshot?.netDifference) ? 'red' : ''}>{money(totals[role])}</b></>}
          </div>
        </article>
      ))}
    </div>
  );
}

/** A second or third DO, a return note or a credit note, each as its own small copy under the three. */
function Extras({ detail }: { detail: ReconciliationDetail }) {
  const ext = detail.extraction as Record<string, { documentNumber: string | null; documentDate?: string | null } | undefined>;
  const present = EXTRA_ROLES.filter((role) => ext[role] || (detail.input?.[`${role}Lines`]?.length ?? 0) > 0);
  if (!present.length) return null;
  return (
    <div className="extras">
      {present.map((role) => (
        <article key={role} className={`copy paper ${role} typed`} aria-label={ROLE_NAMES[role]}>
          <h3>{ROLE_NAMES[role]}</h3>
          <div className="no">{ext[role]?.documentNumber ?? 'No number read'}</div>
          <div className="date">{ext[role]?.documentDate ?? ' '}</div>
          {(detail.input?.[`${role}Lines`] ?? []).map((line) => (
            <a key={line.lineNumber} className="ln" href={previewUrl(detail.id, role)} target="_blank" rel="noreferrer" title="Open the page this line was read from">
              <span title={line.rawName}>{line.rawName}</span>
              <span className="qty">{role === 'return' ? '−' : ''}{line.quantity ?? '?'} {line.unit ?? ''}</span>
              <span className="where">line {line.lineNumber}</span>
              {role === 'credit' && <span className="price">{money(line.netAmount ?? line.unitPrice)}</span>}
            </a>
          ))}
        </article>
      ))}
    </div>
  );
}

const DUPLICATE_REASON = {
  same_number: 'has the same invoice number',
  similar_number: 'has almost the same invoice number',
  same_total_and_date: 'has the same total and invoice date',
} as const;

/** Other checks of this supplier that may be the same invoice. A warning; only a second approval of one number is refused. */
function Duplicates({ detail }: { detail: ReconciliationDetail }) {
  const list = detail.duplicateWarnings ?? [];
  if (!list.length) return null;
  const approved = list.some((w) => w.reason === 'same_number' && w.status === 'approved');
  return (
    <div className="dup-warn" role="note">
      <b>{approved ? 'This invoice number is already approved. It cannot be paid twice.' : 'This may be an invoice you have already checked.'}</b>
      <ul>
        {list.map((w) => (
          <li key={w.reconciliationId}>
            <a href={'#/r/' + w.reconciliationId}>{w.invoiceNumber ?? 'An invoice'}</a> from the {w.branchId} branch {DUPLICATE_REASON[w.reason]}
            {w.reason === 'same_total_and_date' && w.invoiceTotal ? ` (${money(w.invoiceTotal)}, ${w.invoiceDate})` : ''}. <Status status={w.status} />
          </li>
        ))}
      </ul>
      <span className="soft small">Check with the supplier before you approve. A resent invoice or a statement copy is not a new charge.</span>
    </div>
  );
}

function sumLines(lines: DocumentLine[]) {
  const sen = lines.reduce((t, l) => t + (l.netAmount ? Math.round(Number(l.netAmount) * 100) : 0), 0);
  const s = String(sen).padStart(3, '0');
  return s.slice(0, -2) + '.' + s.slice(-2);
}

function Originals({ detail }: { detail: ReconciliationDetail }) {
  const ext = detail.extraction as Record<string, { source?: string; missingFields: string[]; error?: string } | undefined>;
  return (
    <section className="originals">
      <h2>Originals</h2>
      <div className="files">
        {[...ROLES, ...EXTRA_ROLES].filter((r) => ext[r]).map((role) => {
          const e = ext[role]!;
          const how = e.error ? 'Could not be read' : e.source === 'ai_vision' ? 'Scan or photo, read by ILMU vision. Check it against the original'
            : e.source === 'ocr' ? 'Scan or photo, read by OCR. Check it against the original' : e.source === 'pdf_text' ? 'Text read from the PDF' : 'Needs reading by hand';
          return (
            <a key={role} className="file" href={previewUrl(detail.id, role)} target="_blank" rel="noreferrer">
              <span className={`pg paper ${role}`}><i /><i style={{ width: '70%' }} /><i /><i className="hit" /><i /><i style={{ width: '55%' }} /></span>
              <span><b>Open the {ROLE_SHORT[role]}</b>{how}</span>
            </a>
          );
        })}
      </div>
    </section>
  );
}

function Message({ detail }: { detail: ReconciliationDetail }) {
  const [language, setLanguage] = useState<AiLanguage>('ms');
  const [result, setResult] = useState<AuditNarrativeResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const draft = async (lang: AiLanguage) => {
    setLanguage(lang); setBusy(true); setError(''); setCopied(false);
    try { setResult(await draftAuditNarrative(detail.id, lang)); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  const n = result?.narrative;
  const text = n ? `${n.supplierMessage.subject}\n\n${n.supplierMessage.body}` : '';
  return (
    <section className="message">
      <h2>Message to {detail.supplierId}</h2>
      <div className="langs" role="tablist">
        {(['en', 'ms', 'zh'] as const).map((l) => (
          <button key={l} role="tab" aria-selected={language === l && Boolean(n)} className={language === l && n ? 'on' : ''} disabled={busy} onClick={() => draft(l)}>
            {{ en: 'English', ms: 'Bahasa Malaysia', zh: '中文' }[l]}
          </button>
        ))}
      </div>
      {!n && !busy && !error && <p className="soft small">Choose a language and ILMU drafts a message asking the supplier to confirm or correct the invoice. Every amount in it comes from the check above.</p>}
      {busy && <p className="soft small">Drafting…</p>}
      {error && <ErrorBox message={error} />}
      {n && (
        <>
          <div className="letter paper">
            <div className="subj">{n.supplierMessage.subject}</div>
            <p style={{ whiteSpace: 'pre-wrap' }}>{n.supplierMessage.body}</p>
          </div>
          <div className="under"><span>Drafted by {result?.model}. Read it before you send it.</span>
            <button className="linkish" onClick={async () => { await navigator.clipboard?.writeText(text).catch(() => undefined); setCopied(true); }}>{copied ? 'Copied' : 'Copy message'}</button></div>
        </>
      )}
    </section>
  );
}

/** The money: what the invoice asks, what the PO and signed DO support, and the difference split by cause. */
function Tally({ detail }: { detail: ReconciliationDetail }) {
  const s = detail.snapshot;
  if (!s) return null;
  const over = positive(s.netDifference);
  const settled = s.findings.length > 0 && !over;
  return (
    <section className={`tally ${over ? 'over' : settled ? 'settled' : 'even'}`}>
      <div className="head">{over ? 'Difference found' : s.findings.length ? 'Nothing left to pay extra' : 'Everything matches'}</div>
      <div className="big">{money(s.netDifference)}</div>
      {over && (
        <div className="split">
          {positive(s.quantityDifferenceTotal) && <div><span>Quantity not delivered</span><b>{money(s.quantityDifferenceTotal)}</b></div>}
          {positive(s.priceDifferenceTotal) && <div><span>Price above the PO</span><b>{money(s.priceDifferenceTotal)}</b></div>}
          {s.creditTotal !== undefined && <div><span>Less credit note</span><b>−{money(s.creditTotal)}</b></div>}
        </div>
      )}
      <div className="sums">
        <div className="t"><span>Invoice {detail.extraction.invoice?.documentNumber ?? ''}</span><span>{money(s.invoiceTotal)}</span></div>
        {s.creditTotal !== undefined && !over && <div className="t"><span>Credit note {detail.extraction.credit?.documentNumber ?? ''}</span><span>−{money(s.creditTotal)}</span></div>}
        <div className="t"><span>PO and signed {detail.input?.do2Lines?.length || detail.input?.returnLines?.length ? 'DOs, after returns,' : 'DO'} support</span><span>{money(s.payableAmount)}</span></div>
      </div>
    </section>
  );
}

const MATCH_ROLES: DocumentRole[] = ['po', 'do', 'do2', 'do3', 'return', 'invoice', 'credit'];

/** The three-way match as a table: one block per product, one row per document, differences in red. */
function MatchTable({ detail }: { detail: ReconciliationDetail }) {
  const bad = marks(detail);
  const order: string[] = [];
  const byKey = new Map<string, Array<{ role: DocumentRole; line: DocumentLine }>>();
  for (const role of MATCH_ROLES) {
    for (const line of detail.input?.[`${role}Lines` as 'poLines'] ?? []) {
      const key = keyOf(line);
      if (!byKey.has(key)) { byKey.set(key, []); order.push(key); }
      byKey.get(key)!.push({ role, line });
    }
  }
  const ext = detail.extraction as Record<string, { documentNumber: string | null } | undefined>;
  const flagged = new Set((detail.snapshot?.findings ?? []).map((f) => f.productKey));
  const unmatched = new Set((detail.snapshot?.unmatchedLines ?? []).map((u) => `${u.role}|${u.lineNumber}`));
  return (
    <table className="match">
      <thead><tr><th>Product and document</th><th className="num">Quantity</th><th className="num">Unit price</th><th className="num">Amount</th></tr></thead>
      {order.map((key) => (
        <tbody key={key} className={flagged.has(key) ? 'flagged' : ''}>
          <tr className="product"><th colSpan={4} scope="rowgroup">{key}{flagged.has(key) ? <span className="state wait">Differs</span> : <span className="state ok">Matches</span>}</th></tr>
          {byKey.get(key)!.map(({ role, line }) => {
            const qBad = bad.has(`${key}|${role}|qty`);
            const pBad = bad.has(`${key}|${role}|price`);
            return (
              <tr key={role + line.lineNumber} className={unmatched.has(`${role}|${line.lineNumber}`) ? 'loose' : ''}>
                <td><span className={`doc ${role}`}>{ROLE_SHORT[role]}</span> <span className="typed">{ext[role]?.documentNumber ?? ''}</span> <span className="soft small">line {line.lineNumber}</span></td>
                <td className={`num typed${qBad ? ' bad' : ''}`}>{role === 'return' ? '−' : ''}{line.quantity ?? '?'} {line.unit ?? ''}</td>
                <td className={`num typed${pBad ? ' bad' : ''}`}>{line.unitPrice ? money(line.unitPrice) : '—'}</td>
                <td className="num typed">{line.netAmount ? money(line.netAmount) : '—'}</td>
              </tr>
            );
          })}
        </tbody>
      ))}
    </table>
  );
}

/** What the Audit Agent concluded and what to do next, per finding. */
function Summary({ detail }: { detail: ReconciliationDetail }) {
  const findings = detail.findings ?? [];
  if (!detail.auditRunId || detail.status === 'input_review') {
    return <p className="soft">Run the audit and the Audit Agent explains every difference here, with what to do next.</p>;
  }
  if (!findings.length) return <p className="soft">Every line matches across the documents. Nothing to follow up.</p>;
  return <div className="ruled">{findings.map((f) => <Finding key={findingKey(f)} f={f} open={false} />)}</div>;
}

/** The fixed rules the Audit Agent applies, so finance can see why a figure is what it is. */
function Rules({ detail }: { detail: ReconciliationDetail }) {
  return (
    <div className="rules">
      <p className="lede">The Audit Agent uses fixed rules with exact decimal money. AI reads documents and writes explanations, but never sets an amount. Rule version {detail.ruleVersion}.</p>
      <ol>
        <li><b>Match lines by product.</b> A line on the PO, DO and invoice is the same product when the name or the product it was paired with is the same. Differently named items are paired by finance, with ILMU suggesting pairs.</li>
        <li><b>Billable quantity is the smallest of the three.</b> What was ordered, what was signed for (all delivery orders added up, returns taken off) and what was invoiced. Anything invoiced above that is <i>quantity not delivered</i>, at the invoice price.</li>
        <li><b>The agreed price is the PO price.</b> The invoice price above it, on the billable quantity, is <i>price above the PO</i>. A lower price shows as a saving.</li>
        <li><b>Units must agree.</b> CTN against BTL is not compared until finance confirms the packaging, such as 1 CTN = 12 BTL.</li>
        <li><b>Line totals must add up.</b> An invoice line whose amount is not quantity times price is flagged before anything else.</li>
        <li><b>A credit note settles differences on its products,</b> quantity first, then price. A difference it settles in full needs no explanation.</li>
        <li><b>Approval needs evidence.</b> Every difference explained or settled, every document number read, the signed DO confirmed, and the same supplier invoice number never approved twice.</li>
      </ol>
    </div>
  );
}

function Finding({ f, decision, onDecide, open }: { f: InvestigatedFinding; decision?: string; onDecide?: (status: string) => void; open: boolean }) {
  return (
    <div className="find">
      <div className="ft"><span>{FINDING_TITLES[f.type] ?? f.type}</span>{positive(f.amount) && <span>{money(f.amount)}</span>}</div>
      <p>{f.productKey}: {f.description}</p>
      {f.creditedAmount !== undefined && positive(f.creditedAmount) && (
        <p className="credited">{f.remainingAmount === '0.00' ? `Settled by the credit note (${money(f.creditedAmount)}). Nothing left to query.`
          : `The credit note covers ${money(f.creditedAmount)}; ${money(f.remainingAmount)} is left to query.`}</p>
      )}
      <div className="refs">{(f.evidence ?? []).map((e) => <span key={e.role + e.lineNumber} className={`doc ${e.role}`}>{ROLE_SHORT[e.role]} line {e.lineNumber}</span>)}</div>
      {f.recommendation && <p className="next"><b>Next:</b> {f.recommendation}</p>}
      {f.investigation.some((s) => s.tool !== 'retrieve_document_evidence()') && <ul className="checked">{f.investigation.filter((s) => s.tool !== 'retrieve_document_evidence()').map((step, i) => <li key={i}>{step.result}</li>)}</ul>}
      {open && onDecide && f.remainingAmount !== '0.00' && (
        <label className="decide-one">Outcome
          <select value={decision ?? 'needs_information'} onChange={(e) => onDecide(e.target.value)}>
            <option value="needs_information">Waiting for information</option>
            <option value="explained">Explained, can be paid</option>
            <option value="confirmed">A real difference</option>
          </select>
        </label>
      )}
    </div>
  );
}

function Decision({ detail, onDone }: { detail: ReconciliationDetail; onDone: (decision: 'approve' | 'hold') => void }) {
  const findings = detail.findings ?? [];
  const [decisions, setDecisions] = useState<Record<string, string>>({});
  const [note, setNote] = useState('');
  const actor = useActor();
  const named = namedByAccount(actor);
  const [reviewer, setReviewer] = useState('');
  const signer = named ? actor.name : reviewer.trim();
  const [receipt, setReceipt] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const s = detail.snapshot;
  const blocked = findings.filter((f) => HARD.includes(f.type));
  // A difference the credit note settles in full needs no explanation.
  const open = findings.filter((f) => f.remainingAmount !== '0.00');
  const unexplained = open.filter((f) => decisions[findingKey(f)] !== 'explained');
  const canApprove = Boolean(s?.comparableLineCount && !s.unmatchedLines.length && receipt && signer && !blocked.length && !unexplained.length && (!open.length || note.trim()));
  const why = !receipt ? 'Tick that you have seen the signed delivery order.' : !signer ? 'Enter your name.'
    : blocked.length ? 'Resolve the missing evidence or units first. Hold it until then.'
    : unexplained.length ? 'Mark each finding as explained, with a note, to approve.' : open.length && !note.trim() ? 'Add a note explaining the findings.' : '';
  const submit = async (decision: 'approve' | 'hold') => {
    if (!detail.auditRunId) return;
    setBusy(true); setError('');
    try {
      await submitReview(detail.id, {
        auditRunId: detail.auditRunId, expectedRevision: detail.revision, decision, ...(named ? {} : { reviewedBy: signer || 'Finance' }), receiptConfirmed: receipt,
        note: note.trim() || undefined,
        findingDecisions: findings.map((f) => ({ type: f.type, productKey: f.productKey, status: decisions[findingKey(f)] ?? 'needs_information',
          note: decisions[findingKey(f)] === 'explained' ? note.trim() || undefined : undefined })),
      });
      onDone(decision);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <>
      {canDecide(actor) && open.length > 0 && (
        <section>
          <h2>Outcome of each difference</h2>
          <div className="outcomes ruled">
            {open.map((f) => (
              <label key={findingKey(f)}>
                <span><b>{FINDING_TITLES[f.type] ?? f.type}</b><small>{f.productKey}{positive(f.remainingAmount ?? f.amount) ? `, ${money(f.remainingAmount ?? f.amount)}` : ''}</small></span>
                <select value={decisions[findingKey(f)] ?? 'needs_information'} onChange={(e) => setDecisions((p) => ({ ...p, [findingKey(f)]: e.target.value }))}>
                  <option value="needs_information">Waiting for information</option>
                  <option value="explained">Explained, can be paid</option>
                  <option value="confirmed">A real difference</option>
                </select>
              </label>
            ))}
          </div>
        </section>
      )}
      {!canDecide(actor) ? (
        <section>
          <h2>Finance decides</h2>
          <p className="soft small">The audit is ready. A finance colleague approves or holds this invoice; it is waiting in their list.</p>
        </section>
      ) : <section>
        <h2>Your decision</h2>
        <div className="decide">
          <label className="tick"><input type="checkbox" checked={receipt} onChange={(e) => setReceipt(e.target.checked)} /> I have seen the signed delivery order</label>
          {named ? <span className="who-line">Recorded as {actor.name}</span>
            : <input className="who" placeholder="Your name" value={reviewer} onChange={(e) => setReviewer(e.target.value)} aria-label="Your name" />}
          <textarea className="note" rows={2} placeholder="Note for the record, e.g. what the supplier said" value={note} onChange={(e) => setNote(e.target.value)} />
          <div className="acts">
            <button className="btn ghost" disabled={busy} onClick={() => submit('hold')}>Put on hold</button>
            <button className="btn" disabled={busy || !canApprove} onClick={() => submit('approve')}>Approve</button>
          </div>
          {why && <span className="why">{why}</span>}
          {error && <ErrorBox message={error} />}
        </div>
      </section>}
    </>
  );
}

function Outcome({ detail, fresh }: { detail: ReconciliationDetail; fresh: boolean }) {
  const r = detail.review;
  if (!r) return null;
  const approved = r.decision === 'approve';
  return (
    <section className="outcome">
      <span className={`stamp ${approved ? 'approve' : 'hold'}${fresh ? ' fresh' : ''}`}>{approved ? <>APPROVED</> : <>ON<br />HOLD</>}</span>
      <div>
        <p><b>{approved ? 'Approved' : 'Put on hold'}</b> by {r.reviewedBy}, {new Date(r.decidedAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</p>
        {r.note && <p className="soft small">“{r.note}”</p>}
        <a className="btn plain" href={exportCsvUrl(detail.id)}>Download the CSV</a>
      </div>
    </section>
  );
}

export function Reconciliation({ id, aiPairing, aiNarrative, onChanged }: { id: string; aiPairing: boolean; aiNarrative: boolean; onChanged: () => void }) {
  const [detail, setDetail] = useState<ReconciliationDetail | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [fresh, setFresh] = useState(false);
  const [version, setVersion] = useState(0);
  const [tab, setTab] = useState<'match' | 'originals' | 'rules'>('match');
  const load = useCallback(async () => {
    try { setDetail(await fetchReconciliation(id)); setError(''); } catch (e) { setError((e as Error).message); }
  }, [id]);
  useEffect(() => { void load(); }, [load]);
  if (error && !detail) return <ErrorBox message={error} />;
  if (!detail) return <p className="soft">Loading…</p>;

  const act = async (work: () => Promise<unknown>) => {
    setBusy(true); setError('');
    try { await work(); await load(); onChanged(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  const decided = detail.status === 'approved' || detail.status === 'on_hold';
  const audited = Boolean(detail.auditRunId) && detail.status !== 'input_review';
  return (
    <>
      <div className="crumb"><a href="#/audit">Audit Agent</a> / <a href="#/audit/all">All checks</a></div>
      <h1 className="rec-title">{headline(detail)}</h1>
      <div className="meta-row"><Status status={detail.status} /><span>{detail.branchId} branch</span><span>Checked {new Date(detail.createdAt).toLocaleDateString('en-MY', { day: 'numeric', month: 'short', year: 'numeric' })}</span></div>
      {error && <div style={{ marginTop: 12 }}><ErrorBox message={error} /></div>}
      <Duplicates detail={detail} />

      <nav className="page-tabs" aria-label="Views of this check">
        {([['match', 'Three-way match'], ['originals', 'Original documents'], ['rules', 'Matching rules']] as const).map(([key, label]) => (
          <button key={key} className={tab === key ? 'on' : ''} aria-current={tab === key ? 'page' : undefined} onClick={() => setTab(key)}>{label}</button>
        ))}
      </nav>

      <div className="rec-body">
        <div>
          {/* On narrow screens the money comes first; the side column follows the main one there. */}
          <div className="tally-top"><Tally detail={detail} /></div>
          {tab === 'match' && (detail.status === 'failed' ? (
            <div className="next-step">
              <p>At least one file could not be read. Try reading it again, or upload a clearer copy as a new check.</p>
              <button className="btn" disabled={busy} onClick={() => act(() => retryExtraction(detail.id, detail.revision))}>Try reading again</button>
            </div>
          ) : (
            <>
              <MatchTable detail={detail} />
              {(detail.snapshot?.unmatchedLines.length ?? 0) > 0 && !decided && (
                <p className="note-line">Lines shaded grey could not be matched. <button className="linkish" onClick={() => setTab('originals')}>Correct or pair them in the original documents</button>.</p>
              )}
              <section className="summary">
                <h2>What the Audit Agent found</h2>
                <Summary detail={detail} />
                <div className="sum-acts">
                  <button className="btn plain" onClick={() => setTab('originals')}>View the original documents</button>
                  {aiNarrative && audited && (detail.findings?.length ?? 0) > 0 && <button className="btn plain" onClick={() => document.getElementById('follow-up')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>Follow up with the supplier</button>}
                </div>
              </section>
              {aiNarrative && audited && (detail.findings?.length ?? 0) > 0 && <div id="follow-up"><Message detail={detail} /></div>}
            </>
          ))}
          {tab === 'originals' && (
            <>
              {detail.status !== 'failed' && <><Copies detail={detail} /><Extras detail={detail} /></>}
              <p className="note-line">Underlined in red: a figure the other copies do not support. Select a line to open the page it was read from.</p>
              {!decided && detail.status !== 'failed' && (
                <details className="fix" open={detail.status === 'input_review' && (detail.snapshot?.unmatchedLines.length ?? 0) > 0}>
                  <summary>Correct what was read, pair differently named items, or confirm a unit conversion</summary>
                  <InputReviewWorkspace key={version} reconciliationId={detail.id} aiPairing={aiPairing} onInputChanged={() => { setVersion((v) => v + 1); void load(); onChanged(); }} />
                </details>
              )}
              <Originals detail={detail} />
            </>
          )}
          {tab === 'rules' && <Rules detail={detail} />}
        </div>

        <div className="aside">
          <div className="tally-side"><Tally detail={detail} /></div>
          {detail.status === 'input_review' && (
            <section>
              <h2>Next step</h2>
              <p className="soft small" style={{ marginBottom: 10 }}>Check the lines read from the documents. When they are right, the Audit Agent matches them and explains every difference.</p>
              <button className="btn" disabled={busy} onClick={() => act(() => runAudit(detail.id))}>{busy ? 'Checking…' : 'Run the audit'}</button>
            </section>
          )}
          {detail.status === 'finance_review' && <Decision detail={detail} onDone={() => { setFresh(true); void act(async () => undefined); }} />}
          {decided && <Outcome detail={detail} fresh={fresh} />}
        </div>
      </div>
    </>
  );
}
