import { useEffect, useMemo, useState } from 'react';
import { fetchAgentRuns, fetchBranchPrices, fetchPriceHistory, type AgentRun, type BranchPricesResponse, type PriceHistoryResponse } from '../services/api';
import { InsightsPanel } from '../components/AiPanels';
import { ErrorBox, money } from '../ui';
import { runSummary, stepText, taskTitle } from '../agentText';
import { PriceLines, type Series } from '../charts';
import './pages.css';

const monthKey = (date: string) => date.slice(0, 7);

/** Intelligence Agent: approved prices over time, across branches, and the full list. */
export function Intelligence() {
  const [data, setData] = useState<PriceHistoryResponse | null>(null);
  const [branches, setBranches] = useState<BranchPricesResponse | null>(null);
  const [tab, setTab] = useState<'monitor' | 'branches' | 'approved'>('monitor');
  const [error, setError] = useState('');
  useEffect(() => {
    fetchPriceHistory().then(setData).catch((e: Error) => setError(e.message));
    fetchBranchPrices().then(setBranches).catch(() => undefined);
  }, []);
  if (error) return <ErrorBox message={error} />;
  if (!data) return <p className="soft">Loading…</p>;
  return (
    <>
      <h1>Intelligence Agent</h1>
      <p className="lede">Prices from invoices you approved, and only those. A held or disputed invoice never changes this history.</p>
      <nav className="page-tabs" aria-label="Price views">
        {([['monitor', 'Price over time'], ['branches', 'Across branches'], ['approved', 'Approved prices']] as const).map(([key, label]) => (
          <button key={key} className={tab === key ? 'on' : ''} aria-current={tab === key ? 'page' : undefined} onClick={() => setTab(key)}>{label}</button>
        ))}
      </nav>
      {tab === 'monitor' && <Monitor data={data} />}
      {tab === 'branches' && (branches ? <BranchTable data={branches} /> : <p className="soft">Loading…</p>)}
      {tab === 'approved' && <Approved data={data} />}
    </>
  );
}

function Monitor({ data }: { data: PriceHistoryResponse }) {
  const products = useMemo(() => {
    const count = new Map<string, number>();
    for (const o of data.observations) count.set(`${o.productKey}|${o.unit}`, (count.get(`${o.productKey}|${o.unit}`) ?? 0) + 1);
    return [...count.entries()].sort((a, b) => b[1] - a[1]).map(([k]) => k);
  }, [data]);
  const [product, setProduct] = useState(products[0] ?? '');
  if (!products.length) return <p className="empty">Approve an invoice and its prices appear here.</p>;
  const [name, unit] = product.split('|');
  const list = data.observations.filter((o) => o.productKey === name && o.unit === unit);
  const months = [...new Set(list.map((o) => monthKey(o.purchaseDate)))].sort();
  // One line per branch, at most four (the most bought); each month shows the latest approved price.
  const byBranch = new Map<string, typeof list>();
  for (const o of list) byBranch.set(o.branchId, [...(byBranch.get(o.branchId) ?? []), o]);
  const series: Series[] = [...byBranch.entries()].sort((a, b) => b[1].length - a[1].length).slice(0, 4).map(([branch, obs]) => ({
    name: branch,
    points: [...new Set(obs.map((o) => monthKey(o.purchaseDate)))].sort().map((m) => {
      const inMonth = obs.filter((o) => monthKey(o.purchaseDate) === m).sort((a, b) => a.purchaseDate.localeCompare(b.purchaseDate));
      return { month: m, value: Number(inMonth[inMonth.length - 1].unitPrice) };
    }),
  }));
  return (
    <div className="monitor">
      <div className="monitor-head">
        <h2>{name}, price per {unit}</h2>
        <label className="filters-inline">Product
          <select value={product} onChange={(e) => setProduct(e.target.value)}>
            {products.map((p) => <option key={p} value={p}>{p.replace('|', ', per ')}</option>)}
          </select>
        </label>
      </div>
      <PriceLines months={months} series={series} unit={unit} />
      <div className="changes ruled">
        {series.map((s) => {
          const [prev, last] = s.points.slice(-2);
          const change = prev ? ((last.value - prev.value) / prev.value) * 100 : null;
          return (
            <div key={s.name}>
              <b>{s.name}</b>
              <span>{money(last.value.toFixed(2))} per {unit}</span>
              <span className={change && change > 0 ? 'red' : change && change < 0 ? 'green' : 'soft'}>
                {change === null ? 'No earlier price' : change === 0 ? 'Same as before' : `${change > 0 ? '+' : ''}${change.toFixed(1)}% on the month before`}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** The same product's latest approved price per branch, cheapest first. */
function BranchTable({ data }: { data: BranchPricesResponse }) {
  const differ = data.comparisons.filter((c) => Number(c.spreadPct) > 0);
  const same = data.comparisons.length - differ.length;
  return (
    <section className="branch-prices">
      {differ.length === 0 ? <p className="empty">{same ? `${same} product${same === 1 ? ' costs' : 's cost'} the same in every branch that buys ${same === 1 ? 'it' : 'them'}.`
        : 'Shows here once two branches have approved prices for the same product and unit.'}</p> : (
        <div className="compare-list">
          {differ.map((c) => (
            <table key={c.productKey + c.unit} className="compare">
              <caption><b>{c.productKey}</b> <span className="soft">per {c.unit}, {c.spreadPct}% between the lowest and highest</span></caption>
              <thead><tr><th>Branch</th><th>Supplier</th><th className="num">Latest price</th><th className="num">Bought, last {data.windowDays} days</th><th className="num">Could save</th></tr></thead>
              <tbody>{c.branches.map((b, i) => (
                <tr key={b.branchId}>
                  <td>{b.branchId}{i === 0 && <span className="badge ok">Lowest</span>}{i === c.branches.length - 1 && <span className="badge danger">Highest</span>}</td>
                  <td>{b.supplierId}</td>
                  <td className="num">{money(b.latestPrice)}</td>
                  <td className="num">{b.windowQuantity} {c.unit}</td>
                  <td className="num">{Number(b.estimatedSaving) > 0 ? money(b.estimatedSaving) : '—'}</td>
                </tr>
              ))}</tbody>
            </table>
          ))}
        </div>
      )}
      {differ.length > 0 && same > 0 && <p className="soft small">{same} other product{same === 1 ? ' costs' : 's cost'} the same in every branch.</p>}
      <p className="soft small note-line">Could save is an estimate: the gap to the lowest price times what the branch bought. A lower price may come from another supplier, pack size or a one-off offer.</p>
    </section>
  );
}

function Approved({ data }: { data: PriceHistoryResponse }) {
  const rows = [...data.observations].sort((a, b) => b.purchaseDate.localeCompare(a.purchaseDate));
  if (!rows.length) return <p className="empty">Approve an invoice and its prices appear here.</p>;
  return (
    <table className="data">
      <thead><tr><th>Bought</th><th>Product</th><th>Supplier</th><th>Branch</th><th className="num">Price</th></tr></thead>
      <tbody>{rows.map((o) => (
        <tr key={o.observationId}><td>{o.purchaseDate}</td><td>{o.productKey}</td><td>{o.supplierId}</td><td>{o.branchId}</td><td className="num">{money(o.unitPrice)} / {o.unit}</td></tr>
      ))}</tbody>
    </table>
  );
}

/** Cost saving and negotiation: what the checks recovered, kept apart from what could still be saved, and ILMU's advice. */
export function Savings({ aiInsights }: { aiInsights: boolean }) {
  const [data, setData] = useState<BranchPricesResponse | null>(null);
  const [error, setError] = useState('');
  useEffect(() => { fetchBranchPrices().then(setData).catch((e: Error) => setError(e.message)); }, []);
  if (error) return <ErrorBox message={error} />;
  if (!data) return <p className="soft">Loading…</p>;
  const estimate = data.comparisons.reduce((sen, c) => sen + Math.round(Number(c.estimatedSaving) * 100), 0) / 100;
  const { creditNotes, onHold } = data.results;
  const chances = data.comparisons.flatMap((c) => c.branches.filter((b) => Number(b.estimatedSaving) > 0).map((b) => ({ c, b })))
    .sort((x, y) => Number(y.b.estimatedSaving) - Number(x.b.estimatedSaving));
  return (
    <>
      <h1>Cost saving and negotiation</h1>
      <p className="lede">Money your checks already recovered, set apart from what you could still save by paying every branch's lowest price.</p>
      <section className="ledger two" aria-label="Savings">
        <div><span>Recovered by your checks</span><b className="green">{money(creditNotes.total)}</b><small>Credit notes on {creditNotes.invoices} approved {creditNotes.invoices === 1 ? 'invoice' : 'invoices'}</small></div>
        <div><span>Held back, not paid yet</span><b>{money(onHold.total)}</b><small>Overcharges on {onHold.invoices} {onHold.invoices === 1 ? 'invoice' : 'invoices'} on hold</small></div>
        <div><span>Could still save</span><b>{money(estimate.toFixed(2))}</b><small>Estimate over the last {data.windowDays} days, not money saved</small></div>
      </section>
      <div className="dash-lists">
        <section>
          <h2>Where to save</h2>
          {chances.length === 0 ? <p className="soft small">No branch pays more than another for the same product yet.</p> : (
            <ul className="chances ruled">
              {chances.map(({ c, b }) => (
                <li key={c.productKey + b.branchId}>
                  <span><b>{c.productKey} at {b.branchId}</b>
                    <small>{money(b.latestPrice)} per {c.unit} from {b.supplierId}; {c.lowestBranchId} pays {money(c.lowestPrice)}. Ask {b.supplierId} to match it.</small></span>
                  <b className="fig">{money(b.estimatedSaving)}</b>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section>
          {aiInsights ? <InsightsPanel /> : <><h2>Negotiation advice</h2><p className="soft small">ILMU writes advice from your approved prices when the server has an ILMU API key.</p></>}
        </section>
      </div>
    </>
  );
}

const AGENT: Record<string, string> = { document: 'Document Agent', audit: 'Audit Agent', intelligence: 'Intelligence Agent' };
const PERIODS = [[7, 'Last 7 days'], [30, 'Last 30 days'], [0, 'All time']] as const;

/** Activity Centre: every agent run as a row; a row opens to its steps. */
export function AgentActivity({ go }: { go: (path: string) => void }) {
  const [runs, setRuns] = useState<AgentRun[] | null>(null);
  const [agent, setAgent] = useState('all');
  const [days, setDays] = useState<number>(30);
  const [open, setOpen] = useState<string | null>(null);
  const [error, setError] = useState('');
  useEffect(() => { fetchAgentRuns().then(setRuns).catch((e: Error) => setError(e.message)); }, []);
  if (error) return <ErrorBox message={error} />;
  if (!runs) return <p className="soft">Loading…</p>;
  const since = days ? Date.now() - days * 86_400_000 : 0;
  const shown = runs.filter((r) => (agent === 'all' || r.taskType === agent) && new Date(r.createdAt).getTime() >= since);
  return (
    <>
      <div className="dash-head">
        <div>
          <h1>Activity Centre</h1>
          <p className="lede">Each run of an agent, newest first: what it did, what came out and whether it finished. It records what happened, not the model's reasoning.</p>
        </div>
        <div className="filters">
          <label>Agent<select value={agent} onChange={(e) => setAgent(e.target.value)}>
            <option value="all">All agents</option>
            {Object.entries(AGENT).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select></label>
          <label>Period<select value={days} onChange={(e) => setDays(Number(e.target.value))}>
            {PERIODS.map(([d, label]) => <option key={d} value={d}>{label}</option>)}
          </select></label>
        </div>
      </div>
      {shown.length === 0 ? <p className="empty">No runs in this period.</p> : (
        <table className="activity">
          <thead><tr><th>When</th><th>Agent</th><th>Task</th><th>Result</th><th>Status</th></tr></thead>
          {shown.map((r) => {
            const isOpen = open === r.taskId;
            return (
              <tbody key={r.taskId} className={isOpen ? 'open' : ''}>
                <tr>
                  <td className="when">{new Date(r.createdAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</td>
                  <td><span className={`agent-tag ${r.taskType}`}>{AGENT[r.taskType] ?? r.taskType}</span></td>
                  <td>
                    <button className="linkish task" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : r.taskId)}>{taskTitle(r)}</button>
                    {r.reconciliationId && <button className="linkish open-rec" onClick={() => go('/r/' + r.reconciliationId)}>Open the check</button>}
                  </td>
                  <td className="soft">{r.toolEvents.length ? runSummary(r) : '—'}</td>
                  <td><span className={`state ${r.status === 'failed' ? 'wait' : r.status === 'completed' ? 'ok' : 'neutral'}`}>{r.status === 'failed' ? 'Failed' : r.status === 'completed' ? 'Completed' : 'Running'}</span></td>
                </tr>
                {isOpen && (
                  <tr className="run-steps"><td /><td colSpan={4}>
                    {r.errorMessage && <p className="red small">{r.errorMessage}</p>}
                    <ol>{r.toolEvents.map((e) => <li key={e.eventId} title={e.tool} className={e.status === 'failed' ? 'red' : ''}>{stepText(e)}</li>)}</ol>
                  </td></tr>
                )}
              </tbody>
            );
          })}
        </table>
      )}
    </>
  );
}
