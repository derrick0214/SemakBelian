import { useState } from 'react';
import { ErrorBox } from './SnapshotView';
import { draftAuditNarrative, writePriceInsights, type AiLanguage, type AuditNarrativeResponse, type InsightsResponse } from '../services/api';

/**
 * ILMU-written drafts. Every figure in them comes from the rule engine or approved prices:
 * the server refuses a draft with any other figure. Drafts are not saved and decide nothing.
 */
const LANGUAGE_LABELS: Record<AiLanguage, string> = { en: 'English', ms: 'Bahasa Malaysia', zh: '中文' };
const box = { margin: '1rem 0', padding: '0.75rem', background: '#eef7f1', borderRadius: 8 } as const;

function LanguagePicker({ value, onChange }: { value: AiLanguage; onChange: (value: AiLanguage) => void }) {
  return (
    <select aria-label="Language" value={value} onChange={(e) => onChange(e.target.value as AiLanguage)} style={{ padding: '0.3rem', borderRadius: 6 }}>
      {Object.entries(LANGUAGE_LABELS).map(([code, label]) => <option key={code} value={code}>{label}</option>)}
    </select>
  );
}

export function AuditNarrativePanel({ reconciliationId, auditRunId }: { reconciliationId: string; auditRunId: string }) {
  const [language, setLanguage] = useState<AiLanguage>('en');
  const [result, setResult] = useState<AuditNarrativeResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const run = async () => {
    setBusy(true); setError(null); setCopied(false);
    try { setResult(await draftAuditNarrative(reconciliationId, language)); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  const narrative = result?.auditRunId === auditRunId ? result.narrative : null;
  const message = narrative ? `${narrative.supplierMessage.subject}\n\n${narrative.supplierMessage.body}` : '';
  return (
    <div style={box}>
      <strong style={{ fontSize: '0.85rem' }}>AI write-up (ILMU)</strong>
      <p className="muted" style={{ margin: '0.3rem 0 0.5rem' }}>
        Plain-language explanation of each finding and a draft message to the supplier. Figures come from the rule engine; a draft with any other figure is refused. Nothing is saved or sent.
      </p>
      <LanguagePicker value={language} onChange={setLanguage} />{' '}
      <button className="secondary" onClick={run} disabled={busy}>{busy ? 'Writing…' : 'Draft explanation & supplier message'}</button>
      {error && <div style={{ marginTop: '0.5rem' }}><ErrorBox message={error} /></div>}
      {result && !narrative && result.auditRunId === auditRunId && <p className="muted">{result.reason}</p>}
      {narrative && (
        <div style={{ marginTop: '0.6rem' }}>
          <p>{narrative.summary}</p>
          <ul>{narrative.findings.map((f) => <li key={f.type + f.productKey}><strong>{f.type.replace(/_/g, ' ')}</strong> · {f.productKey}: {f.explanation}</li>)}</ul>
          <h3 style={{ fontSize: '0.85rem', marginTop: '0.6rem' }}>Draft message to supplier</h3>
          <textarea aria-label="Draft message to supplier" readOnly value={message} rows={Math.min(14, message.split('\n').length + 2)} style={{ width: '100%', fontFamily: 'inherit', padding: '0.5rem', borderRadius: 6 }} />
          <button className="secondary" onClick={async () => { await navigator.clipboard?.writeText(message).catch(() => undefined); setCopied(true); }}>{copied ? 'Copied' : 'Copy message'}</button>
          <span className="muted" style={{ marginLeft: '0.5rem', fontSize: '0.8rem' }}>Drafted by {result?.model}. Review before sending.</span>
        </div>
      )}
    </div>
  );
}

export function InsightsPanel() {
  const [language, setLanguage] = useState<AiLanguage>('en');
  const [result, setResult] = useState<InsightsResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async () => {
    setBusy(true); setError(null);
    try { setResult(await writePriceInsights(language)); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  const fact = (supplierId: string, productKey: string) => result?.facts.find((f) => f.supplierId === supplierId && f.productKey === productKey);
  return (
    <div style={box}>
      <strong style={{ fontSize: '0.85rem' }}>AI purchasing insights (ILMU)</strong>
      <p className="muted" style={{ margin: '0.3rem 0 0.5rem' }}>
        Analysis and negotiation points from finance-approved prices only. The price facts are shown next to each point.
      </p>
      <LanguagePicker value={language} onChange={setLanguage} />{' '}
      <button className="secondary" onClick={run} disabled={busy}>{busy ? 'Analysing…' : 'Analyse approved prices'}</button>
      {error && <div style={{ marginTop: '0.5rem' }}><ErrorBox message={error} /></div>}
      {result && !result.insights && <p className="muted">{result.reason}</p>}
      {result?.insights && (
        <div style={{ marginTop: '0.6rem' }}>
          <p>{result.insights.summary}</p>
          <table>
            <thead><tr><th>Product</th><th>Supplier</th><th>Approved prices</th><th>Insight</th><th>Suggestion</th></tr></thead>
            <tbody>
              {result.insights.items.map((item) => {
                const f = fact(item.supplierId, item.productKey);
                return (
                  <tr key={item.supplierId + item.productKey}>
                    <td>{item.productKey}</td>
                    <td>{item.supplierId}</td>
                    <td className="muted">{f && `RM${f.latestPrice}/${f.unit} · ${f.comparison.priceChangePct !== null ? (Number(f.comparison.priceChangePct) > 0 ? '+' : '') + f.comparison.priceChangePct + '%' : 'no earlier price'} · ${f.observations} invoice(s)`}</td>
                    <td>{item.insight}</td>
                    <td>{item.suggestion}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <span className="muted" style={{ fontSize: '0.8rem' }}>Written by {result.model} from {result.facts.length} product price record(s).</span>
        </div>
      )}
    </div>
  );
}
