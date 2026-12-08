import { useCallback, useEffect, useState } from 'react';
import { fetchSavedReconciliations, type AiFeatures } from './services/api';
import { ErrorBox, needsYou } from './ui';
import { Dashboard } from './pages/Dashboard';
import { CheckDelivery } from './pages/CheckDelivery';
import { ReconciliationList } from './pages/ReconciliationList';
import { Reconciliation } from './pages/Reconciliation';
import { AgentActivity, Prices } from './pages/Insights';

type Session = { authRequired: boolean; workspace: string | null; features?: AiFeatures };
const NO_AI: AiFeatures = { aiPairing: false, aiNarrative: false, aiInsights: false, aiVision: false };

/** Routes live in the hash (#/check, #/r/<id>), so the server needs no route config and links survive a reload. */
function useRoute() {
  const read = () => window.location.hash.replace(/^#/, '') || '/';
  const [route, setRoute] = useState(read);
  useEffect(() => {
    const onChange = () => { setRoute(read()); window.scrollTo(0, 0); };
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  const go = useCallback((path: string) => { window.location.hash = path; }, []);
  return [route, go] as const;
}

export default function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    fetch('/api/v1/session')
      .then(async (res) => { if (!res.ok) throw new Error('Could not reach the SemakBelian server'); setSession(await res.json()); })
      .catch((e: Error) => setError(e.message));
  }, []);
  if (!session) return <main className="signin">{error ? <ErrorBox message={error} /> : <p className="soft">Loading…</p>}</main>;
  if (session.authRequired && !session.workspace) return <SignIn onSignedIn={setSession} />;
  return <Shell session={session} onSignedOut={() => setSession({ authRequired: true, workspace: null })} />;
}

function SignIn({ onSignedIn }: { onSignedIn: (s: Session) => void }) {
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return (
    <main className="signin">
      <div className="brand"><img src="/semakbelian-logo.png" alt="SemakBelian" /></div>
      <h1>Sign in to your workspace</h1>
      <p className="lede">Use the workspace token your administrator gave you.</p>
      <form onSubmit={async (event) => {
        event.preventDefault();
        setBusy(true); setError('');
        try {
          const res = await fetch('/api/v1/session', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }) });
          if (!res.ok) throw new Error('That token does not open a workspace. Check it and try again.');
          onSignedIn(await res.json());
        } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
      }}>
        <label className="field">Workspace token<input id="workspace-token" type="password" value={token} onChange={(e) => setToken(e.target.value)} required autoComplete="current-password" /></label>
        <button className="btn" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
        {error && <ErrorBox message={error} />}
      </form>
    </main>
  );
}

function Shell({ session, onSignedOut }: { session: Session; onSignedOut: () => void }) {
  const [route, go] = useRoute();
  const [waiting, setWaiting] = useState(0);
  const ai = session.features ?? NO_AI;
  const refreshCount = useCallback(() => {
    fetchSavedReconciliations().then((r) => setWaiting(r.filter((x) => needsYou(x.status)).length)).catch(() => undefined);
  }, []);
  useEffect(refreshCount, [refreshCount, route]);
  const signOut = async () => { await fetch('/api/v1/session', { method: 'DELETE' }).catch(() => undefined); onSignedOut(); };

  const recId = /^\/r\/([0-9a-f-]{36})$/i.exec(route)?.[1];
  const section = recId ? 'review' : route.split('/')[1] || 'dashboard';
  const link = (path: string, key: string, label: string, count?: number) => (
    <a href={'#' + path} className={section === key ? 'on' : ''} aria-current={section === key ? 'page' : undefined}>{label}{count ? <span className="n">{count}</span> : null}</a>
  );
  let page;
  if (recId) page = <Reconciliation key={recId} id={recId} aiPairing={ai.aiPairing} aiNarrative={ai.aiNarrative} onChanged={refreshCount} />;
  else if (route === '/check') page = <CheckDelivery persistent={session.authRequired} go={go} />;
  else if (route === '/review') page = <ReconciliationList mode="review" go={go} />;
  else if (route === '/all') page = <ReconciliationList mode="all" go={go} />;
  else if (route === '/prices') page = <Prices aiInsights={ai.aiInsights} />;
  else if (route === '/agents') page = <AgentActivity go={go} />;
  else page = <Dashboard go={go} />;

  return (
    <div className="app">
      <aside className="side">
        <div className="brand"><img src="/semakbelian-logo.png" alt="SemakBelian" /></div>
        <div className="org"><b>{session.authRequired ? session.workspace : 'Demo workspace'}</b>{session.authRequired ? 'Finance workspace' : 'Data is cleared when the server restarts'}</div>
        <nav className="nav" aria-label="Main">{link('/', 'dashboard', 'Dashboard')}</nav>
        <nav className="nav" aria-label="Procurement"><h4>Procurement</h4>
          {link('/check', 'check', 'Check a delivery')}
          {link('/review', 'review', 'To review', waiting)}
          {link('/all', 'all', 'All reconciliations')}
        </nav>
        <nav className="nav" aria-label="Cost intelligence"><h4>Cost intelligence</h4>{link('/prices', 'prices', 'Prices and savings')}</nav>
        <nav className="nav" aria-label="Agents"><h4>Agents</h4>{link('/agents', 'agents', 'Agent activity')}</nav>
        <div className="foot">
          {!session.authRequired && <span>Synthetic sample data only</span>}
          {session.authRequired && <button className="linkish" onClick={signOut}>Sign out</button>}
        </div>
      </aside>
      <main>{page}</main>
    </div>
  );
}
