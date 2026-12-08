import type { DocumentRole } from './services/api';
import { canDecide, useActor } from './session';

/** RM with thousands separators; amounts stay decimal strings from the server. */
export function money(value: string | null | undefined) {
  if (value === null || value === undefined || value === '') return '—';
  const negative = value.startsWith('-');
  const [whole, fraction = '00'] = value.replace('-', '').split('.');
  return `${negative ? '−' : ''}RM${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${fraction.padEnd(2, '0').slice(0, 2)}`;
}

export const positive = (value: string | null | undefined) => Boolean(value && !value.startsWith('-') && Number(value) > 0);

const STATUS: Record<string, { text: string; tone: 'wait' | 'hold' | 'ok' | 'neutral' }> = {
  extracting: { text: 'Reading documents', tone: 'neutral' },
  input_review: { text: 'Check what was read', tone: 'wait' },
  auditing: { text: 'Checking', tone: 'neutral' },
  finance_review: { text: 'Waiting for your decision', tone: 'wait' },
  on_hold: { text: 'On hold', tone: 'hold' },
  approved: { text: 'Approved', tone: 'ok' },
  failed: { text: 'A file could not be read', tone: 'wait' },
};

export function Status({ status }: { status: string }) {
  const decides = canDecide(useActor());
  const s = status === 'finance_review' && !decides ? { text: 'Waiting for finance', tone: 'neutral' as const } : STATUS[status] ?? { text: status, tone: 'neutral' as const };
  return <span className={`state ${s.tone}`}>{s.text}</span>;
}

/** Whether a record waits for the person looking. Only those who decide wait on finance_review. */
export const needsYou = (status: string, decides = true) => ['input_review', 'failed', ...(decides ? ['finance_review'] : [])].includes(status);

export const FINDING_TITLES: Record<string, string> = {
  QUANTITY_OVERBILLING: 'Billed more than was delivered',
  PRICE_MISMATCH: 'Price differs from the PO',
  UNAUTHORIZED_ITEM: 'Charged for something not on the PO',
  MISSING_DELIVERY_EVIDENCE: 'Not on the signed delivery order',
  CALCULATION_MISMATCH: 'Line total does not add up',
  UNIT_MISMATCH: 'Ordered and billed in different units',
};

export const ROLE_NAMES: Record<DocumentRole, string> = { po: 'Purchase order', do: 'Delivery order', invoice: 'Supplier invoice', do2: 'Second delivery order', do3: 'Third delivery order', return: 'Return note', credit: 'Credit note' };
export const ROLE_SHORT: Record<DocumentRole, string> = { po: 'PO', do: 'DO', invoice: 'INV', do2: 'DO 2', do3: 'DO 3', return: 'Return', credit: 'CN' };

/** Small stacked tabs showing which copies arrived; a missing copy is a dotted outline. */
export function CopyTabs({ documents }: { documents: DocumentRole[] }) {
  return (
    <span className="tabs" aria-label={`Documents: ${documents.map((d) => ROLE_SHORT[d]).join(', ') || 'none'}`}>
      {(['po', 'do', 'invoice'] as const).map((role) => <i key={role} className={documents.includes(role) ? role : 'none'} />)}
    </span>
  );
}

export function ErrorBox({ message }: { message: string }) {
  return <div className="error-box" role="alert">{message}</div>;
}

export function ago(iso: string) {
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 7) return `${days} days`;
  return new Date(iso).toLocaleDateString('en-MY', { day: 'numeric', month: 'short' });
}
