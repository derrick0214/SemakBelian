import { useEffect, useState } from 'react';
import { ErrorBox } from './SnapshotView';
import { InsightsPanel } from './AiPanels';
import { fetchAgentRuns, fetchPriceHistory, type AgentRun, type PriceHistoryResponse } from '../services/api';

/**
 * Intelligence Agent panel: approved price history + latest comparison,
 * and the shared Agent Activity Centre execution log (blueprint §9.3).
 */
/** refreshKey: change it after an upload, correction, audit or review to reload the panel. */
export function IntelligencePanel({ refreshKey = 0, aiInsights = false }: { refreshKey?: number; aiInsights?: boolean }) {
  const [price, setPrice] = useState<PriceHistoryResponse | null>(null);
  const [runs, setRuns] = useState<AgentRun[]>([]);
  const [error, setError] = useState<string | null>(null);

  const refresh = () => {
    fetchPriceHistory().then(setPrice).catch((e) => setError((e as Error).message));
    fetchAgentRuns().then(setRuns).catch(() => { /* optional panel */ });
  };
  useEffect(refresh, [refreshKey]);

  const fmt = (v: string | null) => (v == null ? '—' : `RM${Number(v).toFixed(2)}`);

  return (
    <section className="card">
      <h2>Cost Intelligence — approved price history</h2>
      <p className="muted" style={{ marginBottom: '1rem' }}>
        Only finance-approved comparable records enter this analysis (contract §4.5).
        <button className="secondary" style={{ marginLeft: '0.75rem', padding: '0.25rem 0.7rem' }} onClick={refresh}>Refresh</button>
      </p>
      {error && <ErrorBox message={error} />}
      {price && (
        <>
          {price.latestComparison && price.latestComparison.status === 'ok' ? (
            <div className="metrics">
              <div className="metric">
                <div className="label">Baseline ({price.latestComparison.baselineDate})</div>
                <div className="value">{fmt(price.latestComparison.baselinePrice)}</div>
              </div>
              <div className="metric">
                <div className="label">Latest approved</div>
                <div className="value">{fmt(price.latestComparison.latestPrice)}</div>
              </div>
              <div className="metric">
                <div className="label">Price change</div>
                <div className={`value ${Number(price.latestComparison.priceChangePct) > 0 ? 'alert' : ''}`}>
                  {Number(price.latestComparison.priceChangePct) > 0 ? '+' : ''}{price.latestComparison.priceChangePct}%
                </div>
              </div>
            </div>
          ) : price.latestComparison ? (
            <p className="muted">{price.latestComparison.reason}</p>
          ) : (
            <p className="muted">No approved observations yet.</p>
          )}
          <table style={{ marginTop: '1rem' }}>
            <thead><tr><th>Date</th><th>Product</th><th>Supplier</th><th>Branch</th><th>Unit price</th></tr></thead>
            <tbody>
              {price.observations.map((o) => (
                <tr key={o.observationId}>
                  <td>{o.purchaseDate}</td>
                  <td>{o.productKey}</td>
                  <td>{o.supplierId}</td>
                  <td>{o.branchId}</td>
                  <td>{fmt(o.unitPrice)} / {o.unit}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      {aiInsights && <InsightsPanel />}

      <h2 style={{ marginTop: '1.5rem' }}>Agent Activity Centre</h2>
      {runs.length === 0 && <p className="muted">No agent runs yet.</p>}
      {runs.slice(0, 10).map((r) => (
        <div key={r.taskId} className="finding" style={{ borderLeftColor: r.status === 'failed' ? '#c0392b' : '#1e8e5a' }}>
          <span className={`badge ${r.status === 'failed' ? 'danger' : 'ok'}`}>{r.taskType.toUpperCase()} {r.status}</span>{' '}
          <strong>{r.taskId}</strong> <span className="muted">attempt {r.attempt}{r.reconciliationId ? ` · ${r.reconciliationId}` : ''}</span>
          {r.errorMessage && <div className="desc">{r.errorMessage}</div>}
          <div style={{ margin: '0.4rem 0' }}>
            {r.toolEvents.map((e) => (
              <div key={e.eventId} className="muted">• {e.tool} — {JSON.stringify(e.resultSummary)}</div>
            ))}
          </div>
        </div>
      ))}
    </section>
  );
}
