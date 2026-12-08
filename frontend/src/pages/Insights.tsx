import { useEffect, useState } from 'react';
import { fetchAgentRuns, fetchBranchPrices, fetchPriceHistory, type AgentRun, type BranchPricesResponse, type PriceHistoryResponse } from '../services/api';
import { InsightsPanel } from '../components/AiPanels';
import { ErrorBox, money } from '../ui';
import { stepText } from '../agentText';
import './pages.css';

export function Prices({ aiInsights }: { aiInsights: boolean }) {
  const [data, setData] = useState<PriceHistoryResponse | null>(null);
  const [branches, setBranches] = useState<BranchPricesResponse | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    fetchPriceHistory().then(setData).catch((e: Error) => setError(e.message));
    fetchBranchPrices().then(setBranches).catch(() => undefined);
  }, []);
  if (error) return <ErrorBox message={error} />;
  if (!data) return <p className="soft">Loading…</p>;
  const c = data.latestComparison;
  const rows = [...data.observations].sort((a, b) => b.purchaseDate.localeCompare(a.purchaseDate));
  return (
    <>
      <h1>Prices and savings</h1>
      <p className="lede">Prices from invoices you approved, and only those. A held or disputed invoice never changes this history.</p>
      <div className="two-cols">
        <div>
          {branches && <BranchPrices data={branches} />}
          <h2>Approved prices</h2>
          {rows.length === 0 ? <p className="empty">Approve an invoice and its prices appear here.</p> : (
            <table>
              <thead><tr><th>Bought</th><th>Product</th><th>Supplier</th><th>Branch</th><th style={{ textAlign: 'right' }}>Price</th></tr></thead>
              <tbody>{rows.map((o) => (
                <tr key={o.observationId}><td>{o.purchaseDate}</td><td>{o.productKey}</td><td>{o.supplierId}</td><td>{o.branchId}</td>
                  <td style={{ textAlign: 'right' }}>{money(o.unitPrice)} / {o.unit}</td></tr>
              ))}</tbody>
            </table>
          )}
        </div>
        <div className="aside">
          <section className="month">
            <h2>Latest change</h2>
            {c?.status === 'ok' ? (
              <div className="ruled">
                <div className="r"><span>{c.productKey}, {c.supplierId}</span><span /></div>
                <div className="r"><span>Earlier ({c.baselineDate})</span><span>{money(c.baselinePrice)}</span></div>
                <div className="r"><span>Latest</span><span>{money(c.latestPrice)}</span></div>
                <div className="r total"><span>Change</span><span className={Number(c.priceChangePct) > 0 ? 'red' : ''}>{Number(c.priceChangePct) > 0 ? '+' : ''}{c.priceChangePct}%</span></div>
              </div>
            ) : <p className="soft small">{c?.reason ?? 'No approved prices yet.'}</p>}
          </section>
          {aiInsights && <section><InsightsPanel /></section>}
        </div>
      </div>
    </>
  );
}

/** Estimated savings across branches, kept apart from money the checks actually recovered. */
function BranchPrices({ data }: { data: BranchPricesResponse }) {
  const estimate = data.comparisons.reduce((sen, c) => sen + Math.round(Number(c.estimatedSaving) * 100), 0);
  const { creditNotes, onHold } = data.results;
  const differ = data.comparisons.filter((c) => Number(c.spreadPct) > 0);
  const same = data.comparisons.length - differ.length;
  return (
    <section className="branch-prices">
      <div className="savings">
        <div>
          <span className="small soft">Estimated, if every branch paid the lowest price</span>
          <b>{money((estimate / 100).toFixed(2))}</b>
          <span className="small soft">Over the last {data.windowDays} days of each product. Not money saved yet.</span>
        </div>
        <div>
          <span className="small soft">Recovered by your checks</span>
          <b className="green">{money(creditNotes.total)}</b>
          <span className="small soft">Credit notes on {creditNotes.invoices} approved invoice{creditNotes.invoices === 1 ? '' : 's'}{Number(onHold.total) > 0 ? `; ${money(onHold.total)} more held on ${onHold.invoices} invoice${onHold.invoices === 1 ? '' : 's'}` : ''}.</span>
        </div>
      </div>
      <h2>Across branches</h2>
      {differ.length === 0 ? <p className="soft small">{same ? `${same} product${same === 1 ? ' costs' : 's cost'} the same in every branch that buys ${same === 1 ? 'it' : 'them'}.`
        : 'Shows here once two branches have approved prices for the same product and unit.'}</p> : (
        <table>
          <thead><tr><th>Product</th><th>Branch</th><th>Supplier</th><th style={{ textAlign: 'right' }}>Latest price</th><th style={{ textAlign: 'right' }}>Bought</th><th style={{ textAlign: 'right' }}>Estimated saving</th></tr></thead>
          <tbody>{differ.flatMap((c) => c.branches.map((b, i) => (
            <tr key={c.productKey + c.unit + b.branchId} className={i === 0 ? 'first' : ''}>
              <td>{i === 0 ? <><b>{c.productKey}</b><span className="soft small"> {c.spreadPct}% apart</span></> : ''}</td>
              <td>{b.branchId}{b.branchId === c.lowestBranchId && <span className="badge ok"> lowest</span>}</td>
              <td>{b.supplierId}</td>
              <td style={{ textAlign: 'right' }}>{money(b.latestPrice)} / {c.unit}</td>
              <td style={{ textAlign: 'right' }}>{b.windowQuantity} {c.unit}</td>
              <td style={{ textAlign: 'right' }} className={Number(b.estimatedSaving) > 0 ? 'red' : 'soft'}>{Number(b.estimatedSaving) > 0 ? money(b.estimatedSaving) : '—'}</td>
            </tr>
          )))}</tbody>
        </table>
      )}
      {differ.length > 0 && same > 0 && <p className="soft small">{same} other product{same === 1 ? ' costs' : 's cost'} the same in every branch.</p>}
      <p className="soft small note-line">A lower price may come from another supplier, pack size or a one-off offer. Ask before you switch.</p>
    </section>
  );
}

const AGENT: Record<string, string> = { document: 'Document Agent', audit: 'Audit Agent', intelligence: 'Intelligence Agent' };

export function AgentActivity({ go }: { go: (path: string) => void }) {
  const [runs, setRuns] = useState<AgentRun[] | null>(null);
  const [filter, setFilter] = useState('all');
  const [error, setError] = useState('');
  useEffect(() => { fetchAgentRuns().then(setRuns).catch((e: Error) => setError(e.message)); }, []);
  if (error) return <ErrorBox message={error} />;
  if (!runs) return <p className="soft">Loading…</p>;
  const shown = runs.filter((r) => filter === 'all' || r.taskType === filter);
  return (
    <>
      <h1>Agent activity</h1>
      <p className="lede">Each step the agents took, newest first, and whether it finished. It records what happened, not the model's reasoning.</p>
      <div className="filter-row" role="tablist">
        {['all', 'document', 'audit', 'intelligence'].map((f) => (
          <button key={f} role="tab" aria-selected={filter === f} className={filter === f ? 'on' : ''} onClick={() => setFilter(f)}>{f === 'all' ? 'All agents' : AGENT[f]}</button>
        ))}
      </div>
      {shown.length === 0 ? <p className="empty">No runs yet.</p> : (
        <div className="runs ruled">
          {shown.map((r) => (
            <div key={r.taskId} className={`run ${r.taskType}`}>
              <time dateTime={r.createdAt}>
                <b>{new Date(r.createdAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}</b>
                {new Date(r.createdAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}
              </time>
              <div>
                <div className="run-head">
                  <b>{AGENT[r.taskType] ?? r.taskType}</b>
                  {r.status !== 'completed' && <span className={`state ${r.status === 'failed' ? 'wait' : 'neutral'}`}>{r.status === 'failed' ? 'Failed' : 'Running'}</span>}
                  {r.attempt > 1 && <span className="soft small">Attempt {r.attempt}</span>}
                  {r.reconciliationId && <button className="linkish" onClick={() => go('/r/' + r.reconciliationId)}>Open the delivery</button>}
                </div>
                {r.errorMessage && <p className="red small">{r.errorMessage}</p>}
                <ul className="tools">
                  {r.toolEvents.map((e) => (
                    <li key={e.eventId} title={e.tool} className={e.status === 'failed' ? 'red' : ''}>{stepText(e)}</li>
                  ))}
                </ul>
              </div>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
