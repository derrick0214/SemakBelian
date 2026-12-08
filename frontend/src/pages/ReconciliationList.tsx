import { useEffect, useState } from 'react';
import { fetchSavedReconciliations, type SavedReconciliation } from '../services/api';
import { ago, CopyTabs, ErrorBox, FINDING_TITLES, money, needsYou, positive, Status } from '../ui';
import { canDecide, useActor } from '../session';
import './pages.css';

function why(r: SavedReconciliation) {
  if (r.status === 'failed') return 'A file could not be read. Try again or upload a clearer copy.';
  if (!r.documents.includes('do')) return 'No signed delivery order yet';
  const titles = [...new Set(r.findingTypes.map((t) => FINDING_TITLES[t] ?? t))];
  if (titles.length) return titles.slice(0, 2).join('; ');
  return r.status === 'input_review' ? 'Check what was read, then run the audit' : 'Everything matches';
}

/** One purchase per row; the coloured tabs show which copies arrived. */
export function Queue({ records, go, compact = false }: { records: SavedReconciliation[]; go: (path: string) => void; compact?: boolean }) {
  return (
    <div className={`ruled${compact ? ' compact' : ''}`}>
      {records.map((r) => (
        <button key={r.id} className="qrow" onClick={() => go('/r/' + r.id)}>
          <CopyTabs documents={r.documents} />
          <span className="sup"><b>{r.supplierId}</b><span>{r.invoiceNumber ?? 'No invoice number'}, {r.branchId}</span></span>
          <span className="why">{why(r)}</span>
          <span className="amt">
            {positive(r.netDifference) && <b className={r.status === 'approved' ? '' : 'red'}>{money(r.netDifference)}</b>}
            {(!positive(r.netDifference) || !needsYou(r.status)) && <Status status={r.status} />}
          </span>
          <span className="age">{ago(r.createdAt) === 'today' ? new Date(r.createdAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : ago(r.createdAt)}</span>
        </button>
      ))}
    </div>
  );
}

export function ReconciliationList({ mode, go }: { mode: 'review' | 'all'; go: (path: string) => void }) {
  const decides = canDecide(useActor());
  const [records, setRecords] = useState<SavedReconciliation[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => { fetchSavedReconciliations().then(setRecords).catch((e: Error) => setError(e.message)); }, []);
  if (error) return <ErrorBox message={error} />;
  if (!records) return <p className="soft">Loading…</p>;
  const shown = mode === 'review' ? records.filter((r) => needsYou(r.status, decides)).sort((a, b) => a.createdAt.localeCompare(b.createdAt)) : records;
  return (
    <>
      <h1>Audit Agent</h1>
      <p className="lede">Every check matches the PO, the signed DO and the invoice line by line. Open one to see what differs and decide.</p>
      <nav className="page-tabs" aria-label="Checks">
        <a href="#/audit" className={mode === 'review' ? 'on' : ''} aria-current={mode === 'review' ? 'page' : undefined}>Waiting for you{records.filter((r) => needsYou(r.status, decides)).length ? ` (${records.filter((r) => needsYou(r.status, decides)).length})` : ''}</a>
        <a href="#/audit/all" className={mode === 'all' ? 'on' : ''} aria-current={mode === 'all' ? 'page' : undefined}>All checks</a>
      </nav>
      <div>
        {shown.length ? <Queue records={shown} go={go} />
          : <p className="empty">{mode === 'review' ? 'Nothing is waiting for you.' : 'No deliveries checked yet.'} <a href="#/document">Check a delivery</a></p>}
      </div>
    </>
  );
}
