import { useEffect, useState } from 'react';
import { fetchMonthlyReport, type MonthlyReport, type ReportTotals } from '../services/api';
import { ErrorBox, money, positive, Status } from '../ui';
import { monthName } from '../charts';
import './pages.css';

/** A cell that a spreadsheet cannot run as a formula. */
const cell = (value: string | number | null) => {
  const s = value === null ? '' : String(value);
  return `"${(/^[=+\-@\t\r]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`;
};

function download(report: MonthlyReport) {
  const lines = [
    ['Checked', 'Branch', 'Supplier', 'Invoice', 'Status', 'Invoiced (MYR)', 'To query (MYR)', 'Credit note (MYR)'],
    ...report.rows.map((r) => [new Date(r.checkedAt).toISOString().slice(0, 10), r.branchId, r.supplierId, r.invoiceNumber, r.status, r.invoiced, r.toQuery, r.credited]),
    [],
    ['Total', '', '', '', `${report.totals.checks} checks`, report.totals.invoiced, report.totals.toQuery, report.totals.credited],
  ];
  const csv = lines.map((l) => l.map(cell).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: `semakbelian-${report.month}${report.branch ? '-' + report.branch.replace(/\W+/g, '-').toLowerCase() : ''}.csv` });
  a.click();
  URL.revokeObjectURL(url);
}

function Group({ title, rows }: { title: string; rows: Array<ReportTotals & { name: string }> }) {
  return (
    <section>
      <h2>{title}</h2>
      <table className="data">
        <thead><tr><th>{title.replace('By ', '').replace(/^\w/, (c) => c.toUpperCase())}</th><th className="num">Checks</th><th className="num">Invoiced</th><th className="num">To query</th><th className="num">Recovered</th></tr></thead>
        <tbody>{rows.map((r) => (
          <tr key={r.name}><td>{r.name}</td><td className="num">{r.checks}</td><td className="num">{money(r.invoiced)}</td>
            <td className={`num${positive(r.toQuery) ? ' red' : ''}`}>{money(r.toQuery)}</td><td className="num">{money(r.credited)}</td></tr>
        ))}</tbody>
      </table>
    </section>
  );
}

export function Reports() {
  const [query, setQuery] = useState<{ month?: string; branch?: string }>({});
  const [report, setReport] = useState<MonthlyReport | null>(null);
  const [error, setError] = useState('');
  useEffect(() => { fetchMonthlyReport(query).then(setReport).catch((e: Error) => setError(e.message)); }, [query]);
  if (error) return <ErrorBox message={error} />;
  if (!report) return <p className="soft">Loading…</p>;
  const t = report.totals;
  return (
    <>
      <div className="dash-head">
        <div>
          <h1>Monthly report</h1>
          <p className="lede">Every check in {monthName(report.month, true)}{report.branch ? ` at ${report.branch}` : ''}, with totals by branch and supplier. Download it for your accounts.</p>
        </div>
        <div className="filters">
          <label>Month<select value={report.month} onChange={(e) => setQuery((q) => ({ ...q, month: e.target.value }))}>
            {report.months.map((m) => <option key={m} value={m}>{monthName(m, true)}</option>)}
          </select></label>
          {report.branches.length > 1 && <label>Branch<select value={report.branch ?? ''} onChange={(e) => setQuery((q) => ({ ...q, branch: e.target.value || undefined }))}>
            <option value="">All branches</option>
            {report.branches.map((b) => <option key={b} value={b}>{b}</option>)}
          </select></label>}
          <button className="btn" disabled={!report.rows.length} onClick={() => download(report)}>Download the CSV</button>
        </div>
      </div>

      <section className="ledger" aria-label="Month totals">
        <div><span>Checks</span><b>{t.checks}</b><small>{t.approved} approved, {t.onHold} on hold</small></div>
        <div><span>Invoiced</span><b>{money(t.invoiced)}</b><small>Total of the invoices checked</small></div>
        <div><span>To query</span><b className={positive(t.toQuery) ? 'red' : ''}>{money(t.toQuery)}</b><small>After credit notes</small></div>
        <div><span>Recovered</span><b className={positive(t.credited) ? 'green' : ''}>{money(t.credited)}</b><small>Credit notes on approved invoices</small></div>
        <div><span>Held back</span><b>{money(t.heldBack)}</b><small>On invoices on hold</small></div>
        <div><span>Waiting</span><b>{t.checks - t.approved - t.onHold}</b><small>Not decided yet</small></div>
      </section>

      {report.rows.length === 0 ? <p className="empty">No checks this month. <a href="#/document">Check a delivery</a></p> : (
        <>
          <div className="dash-lists">
            <Group title="By branch" rows={report.byBranch} />
            <Group title="By supplier" rows={report.bySupplier} />
          </div>
          <section style={{ marginTop: 30 }}>
            <h2>Every check</h2>
            <table className="data">
              <thead><tr><th>Checked</th><th>Branch</th><th>Supplier</th><th>Invoice</th><th>Status</th><th className="num">Invoiced</th><th className="num">To query</th></tr></thead>
              <tbody>{report.rows.map((r) => (
                <tr key={r.reconciliationId}>
                  <td>{new Date(r.checkedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}</td><td>{r.branchId}</td><td>{r.supplierId}</td>
                  <td><a href={'#/r/' + r.reconciliationId} className="typed">{r.invoiceNumber ?? 'No number'}</a></td>
                  <td><Status status={r.status} /></td>
                  <td className="num">{money(r.invoiced)}</td><td className={`num${positive(r.toQuery) ? ' red' : ''}`}>{money(r.toQuery)}</td>
                </tr>
              ))}</tbody>
            </table>
          </section>
        </>
      )}
    </>
  );
}
