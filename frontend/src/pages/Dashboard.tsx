import { useEffect, useState } from 'react';
import { fetchDashboard, fetchSavedReconciliations, type DashboardData, type SavedReconciliation } from '../services/api';
import { ErrorBox, money, needsYou, positive } from '../ui';
import { Queue } from './ReconciliationList';
import { canDecide, useActor } from '../session';
import { Donut, monthName, TrendBars } from '../charts';
import { AlertList } from '../alerts';
import './pages.css';

/** Category colours, validated together for colour-blind separation; status red, green and amber are kept for status. */
const BREAKDOWN = {
  quantity: { label: 'Short delivery', color: '#3E48C2' },
  price: { label: 'Above PO price', color: '#00A88A' },
  not_ordered: { label: 'Not on the PO', color: '#E0732B' },
  duplicate: { label: 'Duplicate invoice', color: '#A33D8F' },
} as const;

export function Dashboard({ go }: { go: (path: string) => void }) {
  const decides = canDecide(useActor());
  const [query, setQuery] = useState<{ month?: string; branch?: string }>({});
  const [data, setData] = useState<DashboardData | null>(null);
  const [waiting, setWaiting] = useState<SavedReconciliation[]>([]);
  const [error, setError] = useState('');
  useEffect(() => { fetchDashboard(query).then(setData).catch((e: Error) => setError(e.message)); }, [query]);
  useEffect(() => {
    fetchSavedReconciliations().then((r) => setWaiting(r.filter((x) => needsYou(x.status, decides)).sort((a, b) => a.createdAt.localeCompare(b.createdAt)))).catch(() => undefined);
  }, [decides]);
  if (error) return <ErrorBox message={error} />;
  if (!data) return <p className="soft">Loading…</p>;

  const k = data.kpis;
  const where = data.branch ? `the ${data.branch} branch` : 'all branches';
  return (
    <>
      <div className="dash-head">
        <div>
          <h1>Procurement overview</h1>
          <p className="lede">{monthName(data.month, true)}, {where}.</p>
        </div>
        <div className="filters">
          <label>Month
            <select value={data.month} onChange={(e) => setQuery((q) => ({ ...q, month: e.target.value }))}>
              {data.months.map((m) => <option key={m} value={m}>{monthName(m, true)}</option>)}
            </select>
          </label>
          {data.branches.length > 1 && (
            <label>Branch
              <select value={data.branch ?? ''} onChange={(e) => setQuery((q) => ({ ...q, branch: e.target.value || undefined }))}>
                <option value="">All branches</option>
                {data.branches.map((b) => <option key={b} value={b}>{b}</option>)}
              </select>
            </label>
          )}
        </div>
      </div>

      <section className="ledger" aria-label="This month">
        <div><span>Invoiced</span><b>{money(k.invoiced)}</b><small>Total of the invoices checked</small></div>
        <div><span>Still to query</span><b className={positive(k.detected) ? 'red' : ''}>{money(k.detected)}</b><small>Unsettled differences and possible duplicates</small></div>
        <div><span>Kept from being paid</span><b className={positive(k.prevented) ? 'green' : ''}>{money(k.prevented)}</b><small>Credit notes and invoices on hold</small></div>
        <div><span>Could save</span><b>{money(k.potentialSavings)}</b><small>Estimate, at the lowest branch price</small></div>
        <div><span>Invoices checked</span><b>{k.invoicesChecked}</b><small>Read and matched by the agents</small></div>
        <div><span>Waiting for someone</span><b>{k.waiting}</b><small>{k.waiting ? <a href="#/audit">Open the list</a> : 'Nothing waiting'}</small></div>
      </section>

      <div className="dash-charts">
        <section>
          <h2>Invoiced per month</h2>
          <TrendBars data={data.trend} selected={data.month} onSelect={(month) => data.months.includes(month) && setQuery((q) => ({ ...q, month }))} />
        </section>
        <section>
          <h2>What the differences were</h2>
          <Donut centre={{ label: 'To query', value: money(k.detected) }}
            slices={data.breakdown.map((b) => ({ key: b.kind, label: BREAKDOWN[b.kind].label, amount: b.amount, color: BREAKDOWN[b.kind].color }))} />
        </section>
      </div>

      <div className="dash-lists">
        <section>
          <h2>Alerts</h2>
          <AlertList alerts={data.alerts} />
        </section>
        <section>
          <h2>Waiting for you</h2>
          {waiting.length ? <Queue records={waiting.slice(0, 5)} go={go} compact /> : (
            <p className="soft small">Nothing is waiting. <a href="#/document">Check a delivery</a></p>
          )}
          {waiting.length > 5 && <a className="all-link" href="#/audit">See all {waiting.length} waiting</a>}
        </section>
      </div>
    </>
  );
}
