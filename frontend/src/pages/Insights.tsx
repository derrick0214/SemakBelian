import { useEffect, useState } from 'react';
import { fetchAgentRuns, fetchPriceHistory, type AgentRun, type PriceHistoryResponse } from '../services/api';
import { InsightsPanel } from '../components/AiPanels';
import { ErrorBox, money } from '../ui';
import './pages.css';

export function Prices({ aiInsights }: { aiInsights: boolean }) {
  const [data, setData] = useState<PriceHistoryResponse | null>(null);
  const [error, setError] = useState('');
  useEffect(() => { fetchPriceHistory().then(setData).catch((e: Error) => setError(e.message)); }, []);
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
      <p className="lede">Every tool each agent ran, what it returned, and whether it finished. This is the record of what happened, not the model's reasoning.</p>
      <div className="filter-row" role="tablist">
        {['all', 'document', 'audit', 'intelligence'].map((f) => (
          <button key={f} role="tab" aria-selected={filter === f} className={filter === f ? 'on' : ''} onClick={() => setFilter(f)}>{f === 'all' ? 'All agents' : AGENT[f]}</button>
        ))}
      </div>
      {shown.length === 0 ? <p className="empty">No runs yet.</p> : (
        <div className="runs ruled">
          {shown.map((r) => (
            <div key={r.taskId} className="run">
              <div className="run-head">
                <b>{AGENT[r.taskType] ?? r.taskType}</b>
                <span className={`state ${r.status === 'failed' ? 'wait' : r.status === 'completed' ? 'ok' : 'neutral'}`}>{r.status === 'failed' ? 'Failed' : r.status === 'completed' ? 'Finished' : 'Running'}</span>
                <time>{new Date(r.createdAt).toLocaleString('en-MY', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit' })}</time>
                {r.reconciliationId && <button className="linkish" onClick={() => go('/r/' + r.reconciliationId)}>Open the delivery</button>}
              </div>
              {r.errorMessage && <p className="red small">{r.errorMessage}</p>}
              <ol className="tools">
                {r.toolEvents.map((e) => (
                  <li key={e.eventId}><code className="typed">{e.tool}</code> <span className="soft">{Object.entries(e.resultSummary).map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : String(v)}`).join(', ')}</span>
                    {e.status === 'failed' && <span className="red"> failed</span>}</li>
                ))}
              </ol>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
