import { useEffect, useState } from 'react';
import { fetchAgentRuns, fetchPriceHistory, fetchSavedReconciliations, type AgentRun, type PriceHistoryResponse, type SavedReconciliation } from '../services/api';
import { ErrorBox, money, needsYou, positive } from '../ui';
import { Queue } from './ReconciliationList';
import { canDecide, useActor } from '../session';
import './pages.css';

const AGENT_NAMES: Record<string, string> = { document: 'Document Agent', audit: 'Audit Agent', intelligence: 'Intelligence Agent' };

function sum(values: Array<string | null>) {
  // Two-decimal amounts summed in sen to stay exact.
  const sen = values.reduce((total, v) => total + (v ? Math.round(Number(v) * 100) : 0), 0);
  const s = String(Math.abs(sen)).padStart(3, '0');
  return (sen < 0 ? '-' : '') + s.slice(0, -2) + '.' + s.slice(-2);
}

export function Dashboard({ go }: { go: (path: string) => void }) {
  const decides = canDecide(useActor());
  const [records, setRecords] = useState<SavedReconciliation[] | null>(null);
  const [runs, setRuns] = useState<AgentRun[]>([]);
  const [prices, setPrices] = useState<PriceHistoryResponse | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    fetchSavedReconciliations().then(setRecords).catch((e: Error) => setError(e.message));
    fetchAgentRuns().then(setRuns).catch(() => undefined);
    fetchPriceHistory().then(setPrices).catch(() => undefined);
  }, []);
  if (error) return <ErrorBox message={error} />;
  if (!records) return <p className="soft">Loading…</p>;

  const waiting = records.filter((r) => needsYou(r.status, decides)).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const over = waiting.filter((r) => positive(r.netDifference)).length;
  const differences = sum(records.filter((r) => positive(r.netDifference)).map((r) => r.netDifference));
  const held = sum(records.filter((r) => r.status === 'on_hold' && positive(r.netDifference)).map((r) => r.netDifference));
  const comparison = prices?.latestComparison;

  return (
    <>
      <div className="dash-top">
        <div>
          <h1>{waiting.length === 0 ? 'Nothing is waiting for you' : !decides ? `${waiting.length} ${waiting.length === 1 ? 'delivery needs' : 'deliveries need'} your check` : waiting.length === 1 ? '1 invoice is waiting for your decision' : `${waiting.length} invoices are waiting for your decision`}</h1>
          <p className="lede">
            {waiting.length === 0 ? 'Every delivery you checked has been decided. Check a new delivery when the next invoice arrives.'
              : waiting.length === 1 ? (over ? 'It asks for more than was ordered and delivered.' : 'It does not ask for more than was ordered and delivered, but it still needs your check.')
              : `${over === 0 ? 'None of them asks' : over === 1 ? 'One of them asks' : `${over} of them ask`} for more than was ordered and delivered.`}
          </p>
          <div className="dash-go">
            {waiting.length > 0
              ? <button className="btn" onClick={() => go('/r/' + waiting[0].id)}>Review the oldest first</button>
              : <button className="btn" onClick={() => go('/check')}>Check a delivery</button>}
          </div>
        </div>
      </div>

      <div className="two-cols">
        <div>
          <h2>Waiting for you</h2>
          {waiting.length ? <Queue records={waiting.slice(0, 6)} go={go} /> : <p className="empty">No invoices are waiting.</p>}
          {waiting.length > 6 && <a className="all-link" href="#/review">See all {waiting.length} waiting</a>}
        </div>

        <div className="aside">
          {records.length === 0 ? (
            <section className="month"><h2>Your checks</h2><p className="soft small">Totals appear here after your first check.</p></section>
          ) : (
          <section className="month">
              <h2>{records.length === 1 ? 'Your last check' : `Your last ${records.length} checks`}</h2>
              <div className="ruled">
                <div className="r"><span>Invoices checked</span><span>{records.length}</span></div>
                <div className="r"><span>Invoiced</span><span>{money(sum(records.map((r) => r.invoiceTotal)))}</span></div>
                <div className="r"><span>Did not match the PO or DO</span><span className="red">{money(differences)}</span></div>
              </div>
              <div className="r total"><span>Not paid because you held it</span><span>{money(held)}</span></div>
            </section>
          )}

          <section>
            <h2>Approved prices</h2>
            {comparison?.status === 'ok' ? (
              <div className="ruled"><div className="chg">
                <div className="ct"><span>{comparison.productKey}</span><span className={Number(comparison.priceChangePct) > 0 ? 'red' : ''}>{Number(comparison.priceChangePct) > 0 ? '+' : ''}{comparison.priceChangePct}%</span></div>
                <p>{comparison.supplierId}, {money(comparison.baselinePrice)} on {comparison.baselineDate} to {money(comparison.latestPrice)}.</p>
              </div></div>
            ) : <p className="soft small">{prices?.observations.length ? `${prices.observations.length} approved prices so far. A change shows here once a product has an earlier approved price to compare with.` : 'Approved invoices add their prices here.'}</p>}
            <a className="all-link" href="#/prices">Prices and savings</a>
          </section>

          <section>
            <h2>What the agents did</h2>
            {runs.length ? (
              <div className="today ruled">
                {runs.slice(0, 4).map((r) => (
                  <div key={r.taskId}>
                    <time>{new Date(r.createdAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}</time>
                    <span>{AGENT_NAMES[r.taskType] ?? r.taskType}: {r.toolEvents.map((e) => e.tool.replace('()', '').replace(/_/g, ' ')).slice(0, 2).join(', ')}
                      <small>{r.status === 'failed' ? r.errorMessage ?? 'Failed' : `${r.toolEvents.length} step${r.toolEvents.length === 1 ? '' : 's'}`}</small></span>
                  </div>
                ))}
              </div>
            ) : <p className="soft small">Agent runs appear here after you check a delivery.</p>}
            <a className="all-link" href="#/agents">Agent activity</a>
          </section>
        </div>
      </div>
    </>
  );
}
