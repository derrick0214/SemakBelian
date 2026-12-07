import { useCallback, useEffect, useState } from 'react';
import {
  fetchDemoCases,
  fetchReconciliation,
  fetchSavedReconciliations,
  exportCsvUrl,
  runDemoCase,
  uploadDocuments,
  type DemoCase,
  type Snapshot,
  type SavedReconciliation,
} from './services/api';
import { SnapshotView, ErrorBox } from './components/SnapshotView';
import { AuditWorkspace } from './components/AuditWorkspace';
import { IntelligencePanel } from './components/IntelligencePanel';
import type { AiFeatures } from './services/api';
import { InputReviewWorkspace } from './components/InputReviewWorkspace';

type Files = { po?: File; do?: File; invoice?: File };

export default function App() {
  const [session, setSession] = useState<{ authRequired: boolean; workspace: string | null; features?: AiFeatures } | null>(null);
  const [token, setToken] = useState('');
  const [sessionError, setSessionError] = useState('');
  const [working, setWorking] = useState(false);
  useEffect(() => {
    fetch('/api/v1/session')
      .then(async (res) => {
        if (!res.ok) throw new Error('Could not load the workspace');
        setSession(await res.json());
      })
      .catch((error: Error) => setSessionError(error.message));
  }, []);
  if (!session) return <main><p role="status">{sessionError || 'Loading workspace…'}</p></main>;
  if (session.authRequired && !session.workspace) return (
    <main>
      <form className="card" onSubmit={async (event) => {
        event.preventDefault();
        setWorking(true);
        setSessionError('');
        try {
          const res = await fetch('/api/v1/session', {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }),
          });
          if (!res.ok) throw new Error('Could not sign in with this workspace token');
          setSession(await res.json());
          setToken('');
        } catch (error) {
          setSessionError((error as Error).message);
        } finally {
          setWorking(false);
        }
      }}>
        <h1>Sign in to SemakBelian</h1>
        <label htmlFor="workspace-token">Workspace token</label>{' '}
        <input id="workspace-token" type="password" value={token} onChange={(event) => setToken(event.target.value)} required />{' '}
        <button disabled={working}>{working ? 'Signing in…' : 'Sign in'}</button>
        {sessionError && <ErrorBox message={sessionError} />}
      </form>
    </main>
  );
  return <Workspace key={session.workspace ?? 'demo'} persistent={session.authRequired} workspace={session.workspace} ai={session.features ?? NO_AI} onSignOut={async () => {
    try {
      const res = await fetch('/api/v1/session', { method: 'DELETE' });
      if (!res.ok) throw new Error('Could not sign out');
      setSession({ authRequired: true, workspace: null });
    } catch (error) { setSessionError((error as Error).message); }
  }} sessionError={sessionError} />;
}

const NO_AI: AiFeatures = { aiPairing: false, aiNarrative: false, aiInsights: false, aiVision: false };

/** Readable labels for extraction flags shown in the Missing column. */
const MISSING_LABELS: Record<string, string> = { aiTranscriptionReview: 'AI transcription: check against original', imageOCR: 'image needs OCR' };

function Workspace({ persistent, workspace, ai, onSignOut, sessionError }: {
  persistent: boolean; workspace: string | null; ai: AiFeatures; onSignOut: () => Promise<void>; sessionError: string;
}) {
  const [files, setFiles] = useState<Files>({});
  const [branchId, setBranchId] = useState('');
  const [supplierId, setSupplierId] = useState('');
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [auditVersion, setAuditVersion] = useState(0);
  const [uploadResult, setUploadResult] = useState<{
    id: string;
    status: string;
    extraction: Record<string, { documentNumber: string | null; missingFields: string[]; needsManualReview: boolean; lineCount: number; source?: string }>;
    snapshot: Snapshot | null;
    ruleVersion: string;
  } | null>(null);
  /** Bumped after each upload, correction, audit or review so the activity panel reloads. */
  const [activityVersion, setActivityVersion] = useState(0);
  const bumpActivity = useCallback(() => setActivityVersion((v) => v + 1), []);

  const [demoCases, setDemoCases] = useState<DemoCase[]>([]);
  const [demoSnapshot, setDemoSnapshot] = useState<{ name: string; snapshot: Snapshot; ruleVersion: string } | null>(null);
  const [demoError, setDemoError] = useState<string | null>(null);
  const [demoLoading, setDemoLoading] = useState<string | null>(null);
  const [saved, setSaved] = useState<SavedReconciliation[]>([]);
  const [savedError, setSavedError] = useState('');

  const refreshSaved = useCallback(async () => {
    if (!persistent) return;
    try {
      setSaved(await fetchSavedReconciliations());
      setSavedError('');
    } catch (error) {
      setSavedError((error as Error).message);
    }
  }, [persistent]);

  useEffect(() => {
    fetchDemoCases().then(setDemoCases).catch(() => { /* backend offline; demo list hidden */ });
  }, []);
  useEffect(() => { void refreshSaved(); }, [refreshSaved]);

  /** Reloads the upload summary after a correction, so it shows the re-matched snapshot. */
  const refreshUpload = async (id: string) => {
    try {
      const data = await fetchReconciliation(id);
      setUploadResult((current) => current && current.id === id
        ? { ...current, status: data.status, snapshot: data.snapshot, ruleVersion: data.ruleVersion } : current);
    } catch { /* the input review panel shows its own error */ }
  };

  const openSaved = async (id: string) => {
    try {
      const data = await fetchReconciliation(id);
      setAuditVersion((v) => v + 1);
      setUploadResult({ id: data.id, status: data.status, extraction: data.extraction, snapshot: data.snapshot, ruleVersion: data.ruleVersion });
      setSavedError('');
    } catch (error) {
      setSavedError((error as Error).message);
    }
  };

  const setFile = useCallback((role: keyof Files, file?: File) => {
    setFiles((prev) => ({ ...prev, [role]: file }));
  }, []);

  const startReconciliation = async () => {
    setError(null);
    setUploadResult(null);
    if (!files.po || !files.do || !files.invoice) {
      setError('Please select all three documents (PO, Delivery Order, Invoice).');
      return;
    }
    setUploading(true);
    try {
      const res = await uploadDocuments(files, persistent ? { branchId, supplierId } : undefined);
      setUploadResult({ id: res.reconciliationId, status: res.status, extraction: res.extraction, snapshot: res.snapshot, ruleVersion: res.ruleVersion });
      void refreshSaved();
      bumpActivity();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setUploading(false);
    }
  };

  const runDemo = async (demo: DemoCase) => {
    setDemoError(null);
    setDemoLoading(demo.id);
    setDemoSnapshot(null);
    try {
      const res = await runDemoCase(demo.id);
      setDemoSnapshot({ name: demo.name, snapshot: res.snapshot, ruleVersion: res.ruleVersion });
    } catch (e) {
      setDemoError((e as Error).message);
    } finally {
      setDemoLoading(null);
    }
  };

  return (
    <>
      <header>
        <h1>SemakBelian</h1>
        <span className="tagline">Pay Correctly. Purchase Smarter.</span>
        {persistent && <span className="tagline">Workspace {workspace} · <button className="secondary" onClick={onSignOut}>Sign out</button></span>}
      </header>
      <main>
        {sessionError && <ErrorBox message={sessionError} />}
        {persistent && <section className="card">
          <h2>Recent reconciliations</h2>
          {savedError && <ErrorBox message={savedError} />}
          {saved.length === 0 ? <p>No saved reconciliations yet.</p> : <ul>
            {saved.map((record) => <li key={record.id}>
              <button className="secondary" onClick={() => openSaved(record.id)}>{record.invoiceNumber ?? record.id}</button>{' '}
              {record.branchId} · {record.supplierId} · {record.status}
            </li>)}
          </ul>}
        </section>}
        <section className="card">
          <h2>New Procurement Reconciliation</h2>
          {persistent && <p>
            <label>Branch code <input value={branchId} onChange={(event) => setBranchId(event.target.value)} maxLength={80} /></label>{' '}
            <label>Supplier code <input value={supplierId} onChange={(event) => setSupplierId(event.target.value)} maxLength={80} /></label>
          </p>}
          <p className="muted" style={{ marginBottom: '1rem' }}>
            Upload the purchase order, signed delivery order and supplier invoice for one purchase (PDF, JPG, PNG; max 10 MB each).
          </p>
          <div className="upload-row">
            {(['po', 'do', 'invoice'] as const).map((role) => (
              <label key={role} className="upload-slot">
                <span className="role">{role === 'po' ? 'Purchase Order' : role === 'do' ? 'Signed Delivery Order' : 'Supplier Invoice'}</span>
                <input
                  type="file"
                  accept=".pdf,.jpg,.jpeg,.png"
                  onChange={(e) => setFile(role, e.target.files?.[0])}
                />
                {files[role] && <div className="muted">{files[role]!.name}</div>}
              </label>
            ))}
          </div>
          <div style={{ marginTop: '1rem' }}>
            <button onClick={startReconciliation} disabled={uploading || (persistent && (!branchId.trim() || !supplierId.trim()))}>
              {uploading ? 'Extracting…' : 'Start Document Agent'}
            </button>
          </div>
          {error && <div style={{ marginTop: '1rem' }}><ErrorBox message={error} /></div>}

          {uploadResult && (
            <div style={{ marginTop: '1.5rem' }}>
              <p>
                <strong>{uploadResult.id}</strong> — status <span className="badge warn">{uploadResult.status}</span>
              </p>
              <table style={{ margin: '0.75rem 0' }}>
                <thead>
                  <tr><th>Document</th><th>Number</th><th>Lines</th><th>Missing</th></tr>
                </thead>
                <tbody>
                  {Object.entries(uploadResult.extraction).map(([role, ex]) => (
                    <tr key={role}>
                      <td>{role.toUpperCase()}</td>
                      <td>{ex.documentNumber ?? '—'}</td>
                      <td>{ex.lineCount}</td>
                      <td>
                        {ex.missingFields.length === 0
                          ? <span className="badge ok">none</span>
                          : <span className="badge warn">{ex.missingFields.map((field) => MISSING_LABELS[field] ?? field).join(', ')}</span>}
                        {ex.source === 'ai_vision' && <span className="muted" style={{ marginLeft: 6, fontSize: '0.75rem' }}>read by ILMU vision</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {uploadResult.snapshot && <SnapshotView snapshot={uploadResult.snapshot} ruleVersion={uploadResult.ruleVersion} />}
              {uploadResult.status === 'approved' ? (
                <a className="button-link" href={exportCsvUrl(uploadResult.id)}>Download CSV report</a>
              ) : <>
                <InputReviewWorkspace key={uploadResult.id} reconciliationId={uploadResult.id} aiPairing={ai.aiPairing} onInputChanged={() => { setAuditVersion((v) => v + 1); bumpActivity(); void refreshUpload(uploadResult.id); }} />
                <AuditWorkspace key={uploadResult.id + ':' + auditVersion} reconciliationId={uploadResult.id} aiNarrative={ai.aiNarrative} onAudited={bumpActivity} onResolved={() => { void refreshSaved(); bumpActivity(); }} />
              </>}
            </div>
          )}
        </section>

        {demoCases.length > 0 && (
          <section className="card">
            <h2>Reconciliation Simulator — fixed acceptance samples</h2>
            <p className="muted" style={{ marginBottom: '1rem' }}>
              Run the rule engine on contract §6 acceptance cases (structured data, no upload needed).
            </p>
            <div className="demo-cases">
              {demoCases.map((d) => (
                <button key={d.id} className="secondary" onClick={() => runDemo(d)} disabled={demoLoading === d.id}>
                  {demoLoading === d.id ? 'Running…' : d.name}
                </button>
              ))}
            </div>
            {demoError && <div style={{ marginTop: '1rem' }}><ErrorBox message={demoError} /></div>}
            {demoSnapshot && (
              <div style={{ marginTop: '1.25rem' }}>
                <p style={{ marginBottom: '0.75rem' }}>
                  <strong>{demoSnapshot.name}</strong> <span className="muted">— expected: {demoCases.find((c) => c.name === demoSnapshot.name)?.expectation}</span>
                </p>
                <SnapshotView snapshot={demoSnapshot.snapshot} ruleVersion={demoSnapshot.ruleVersion} />
              </div>
            )}
          </section>
        )}

        <IntelligencePanel refreshKey={activityVersion} aiInsights={ai.aiInsights} />

        <section className="card">
          <h2>How the three agents work</h2>
          <p className="muted">
            <strong>Document Agent</strong> reads and validates your documents (deterministic PDF layer is live; OCR/vision comes next).{' '}
            <strong>Audit Agent</strong> runs the three-way matching engine — amounts are computed by deterministic code, never by the AI.{' '}
            <strong>Intelligence Agent</strong> compares approved prices against the local demo history.
          </p>
        </section>
      </main>
    </>
  );
}
