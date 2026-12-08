import type { DashboardAlert } from './services/api';
import { money } from './ui';

const Mark = ({ kind }: { kind: DashboardAlert['kind'] }) => (
  <svg className={`alert-mark ${kind}`} width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {kind === 'overcharge' && <><path d="M12 3 2.5 20h19z" /><path d="M12 10v4M12 17.2v.1" /></>}
    {kind === 'duplicate' && <><rect x="8" y="3.5" width="12" height="14" rx="1.5" /><path d="M16 20.5H5.5a1.5 1.5 0 0 1-1.5-1.5V8" /></>}
    {kind === 'price_rise' && <><path d="m3.5 16.5 6-6 4 4 7-7" /><path d="M15 7.5h5.5V13" /></>}
    {kind === 'branch_gap' && <><path d="M4 20V10M10 20V4M16 20v-7M22 20H2" /></>}
  </svg>
);

/** One line per alert: what happened, where, and the figure that matters. Checks link to their page. */
export function AlertList({ alerts, empty = 'Nothing needs attention.' }: { alerts: DashboardAlert[]; empty?: string }) {
  if (!alerts.length) return <p className="soft small">{empty}</p>;
  return (
    <ul className="alerts ruled">
      {alerts.map((a, i) => {
        const body = (() => {
          switch (a.kind) {
            case 'overcharge': return { title: 'Billed more than ordered and received', where: `${a.supplierId}, ${a.invoiceNumber ?? 'invoice'}, ${a.branchId}`, figure: money(a.amount), tone: 'red' };
            case 'duplicate': return { title: `May repeat ${a.matches}`, where: `${a.supplierId}, ${a.invoiceNumber ?? 'invoice'}, ${a.branchId}`, figure: money(a.amount), tone: 'red' };
            case 'price_rise': return { title: `${a.productKey} costs more`, where: `${a.supplierId}, ${a.branchId}: ${money(a.from)} to ${money(a.to)}`, figure: `+${a.changePct}%`, tone: 'amber' };
            case 'branch_gap': return { title: `${a.productKey} costs less at ${a.lowBranchId}`, where: `${money(a.lowPrice)} against ${money(a.highPrice)} at ${a.highBranchId}`, figure: `${money(a.gap)} / ${a.unit}`, tone: '' };
          }
        })();
        const inner = <><Mark kind={a.kind} /><span className="what"><b>{body.title}</b><small>{body.where}</small></span><span className={`fig ${body.tone}`}>{body.figure}</span></>;
        return <li key={i}>{'reconciliationId' in a ? <a href={'#/r/' + a.reconciliationId}>{inner}</a> : <a href="#/intelligence">{inner}</a>}</li>;
      })}
    </ul>
  );
}
