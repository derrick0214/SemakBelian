import { useMemo, useState } from 'react';
import type { Snapshot } from '../services/api';

export function SnapshotView({ snapshot, ruleVersion }: { snapshot: Snapshot; ruleVersion?: string }) {
  const hasFindings = snapshot.findings.length > 0;
  const fmt = (v: string) => `RM${Number(v).toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  return (
    <>
      <div className="metrics">
        <Metric label="Reference Payable" value={fmt(snapshot.payableAmount)} />
        <Metric label="Invoice Total" value={fmt(snapshot.invoiceTotal)} />
        <Metric
          label="Net Difference"
          value={fmt(snapshot.netDifference)}
          alert={Number(snapshot.netDifference) !== 0}
        />
        <Metric label="Quantity Diff" value={fmt(snapshot.quantityDifferenceTotal)} />
        <Metric label="Price Diff" value={fmt(snapshot.priceDifferenceTotal)} />
      </div>

      <p className="muted">
        {snapshot.comparableLineCount} comparable line(s) · {ruleVersion ? `rule engine v${ruleVersion} · ` : ''}
        {' '}{snapshot.unmatchedLines.length} unmatched line(s)
      </p>

      <h2 style={{ marginTop: '1rem' }}>Findings</h2>
      {hasFindings ? (
        snapshot.findings.map((f, i) => (
          <div key={i} className="finding">
            <span className="badge danger">{f.type.replaceAll('_', ' ')}</span>{' '}
            <strong>{f.productKey}</strong> — <span className="amount">{fmt(f.amount)}</span>
            <div className="desc">{f.description}</div>
            <div className="muted" style={{ marginTop: '0.4rem' }}>
              Evidence: {f.evidence.map((e) => `${e.role.toUpperCase()} #${e.lineNumber}`).join(' · ')}
            </div>
          </div>
        ))
      ) : (
        <p><span className="badge ok">CLEAN</span> No discrepancies detected on comparable lines.</p>
      )}

      {snapshot.unmatchedLines.length > 0 && (
        <>
          <h2 style={{ marginTop: '1rem' }}>Unmatched / Needs Review</h2>
          <table>
            <thead><tr><th>Doc</th><th>Line</th><th>Reason</th></tr></thead>
            <tbody>
              {snapshot.unmatchedLines.map((u, i) => (
                <tr key={i}><td>{u.role.toUpperCase()}</td><td>#{u.lineNumber}</td><td>{u.reason}</td></tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </>
  );
}

function Metric({ label, value, alert }: { label: string; value: string; alert?: boolean }) {
  return (
    <div className="metric">
      <div className="label">{label}</div>
      <div className={`value${alert ? ' alert' : ''}`}>{value}</div>
    </div>
  );
}

export function Loading() {
  return useMemo(() => <p className="muted">Working…</p>, []);
}

export function ErrorBox({ message }: { message: string }) {
  return <div className="error">{message}</div>;
}
