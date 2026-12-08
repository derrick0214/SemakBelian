import { useState } from 'react';
import { ErrorBox } from '../ui';
import { writePriceInsights, type AiLanguage, type InsightsResponse } from '../services/api';

/**
 * ILMU-written drafts. Every figure in them comes from the rule engine or approved prices:
 * the server refuses a draft with any other figure. Drafts are not saved and decide nothing.
 */
const LANGUAGE_LABELS: Record<AiLanguage, string> = { en: 'English', ms: 'Bahasa Malaysia', zh: '中文' };

function LanguagePicker({ value, onChange }: { value: AiLanguage; onChange: (value: AiLanguage) => void }) {
  return (
    <select aria-label="Language" value={value} onChange={(e) => onChange(e.target.value as AiLanguage)} style={{ padding: '0.3rem', borderRadius: 6 }}>
      {Object.entries(LANGUAGE_LABELS).map(([code, label]) => <option key={code} value={code}>{label}</option>)}
    </select>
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
    <div className="insights">
      <h2>Purchasing advice from ILMU</h2>
      <p className="muted small" style={{ margin: '0 0 10px' }}>Analysis and points to raise with suppliers, written from your approved prices only. Each point shows the prices it is based on.</p>
      <LanguagePicker value={language} onChange={setLanguage} />{' '}
      <button className="secondary" onClick={run} disabled={busy}>{busy ? 'Writing…' : 'Write advice'}</button>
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
