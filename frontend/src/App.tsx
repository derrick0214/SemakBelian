import { useCallback, useEffect, useState } from 'react';
import { ApiError, fetchSavedReconciliations, signIn, type AiFeatures } from './services/api';
import { ActorContext, canDecide, ROLE_LABELS, type Actor, type Session } from './session';
import { ErrorBox, needsYou } from './ui';
import { Dashboard } from './pages/Dashboard';
import { CheckDelivery } from './pages/CheckDelivery';
import { ReconciliationList } from './pages/ReconciliationList';
import { Reconciliation } from './pages/Reconciliation';
import { AgentActivity, Prices } from './pages/Insights';
import { Account, People } from './pages/People';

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
  const [signingIn, setSigningIn] = useState(false);
  const [error, setError] = useState('');
  const load = useCallback(() => {
    fetch('/api/v1/session')
      .then(async (res) => { if (!res.ok) throw new Error('Could not reach the SemakBelian server'); setSession(await res.json()); })
      .catch((e: Error) => setError(e.message));
  }, []);
  useEffect(load, [load]);
  if (!session) return <main className="signin">{error ? <ErrorBox message={error} /> : <p className="soft">Loading…</p>}</main>;
  if ((session.authRequired && !session.actor) || signingIn) {
    return <SignIn tokenAllowed={session.authRequired} onCancel={signingIn ? () => setSigningIn(false) : undefined}
      onSignedIn={(s) => { setSigningIn(false); setSession(s); window.location.hash = '/'; }} />;
  }
  return (
    <ActorContext.Provider value={session.actor ?? DEMO_ACTOR}>
      <Shell session={session} onSignIn={() => setSigningIn(true)} onSignedOut={() => { window.location.hash = '/'; load(); }} />
    </ActorContext.Provider>
  );
}

const DEMO_ACTOR: Actor = { kind: 'demo', name: 'Demo user', email: null, role: 'admin', branches: null };

function SignIn({ tokenAllowed, onSignedIn, onCancel }: { tokenAllowed: boolean; onSignedIn: (s: Session) => void; onCancel?: () => void }) {
  const [useToken, setUseToken] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return (
    <main className="signin">
      <div className="brand"><img src="/semakbelian-logo.png" alt="SemakBelian" /></div>
      <h1>Sign in</h1>
      <p className="lede">{useToken ? 'The workspace token signs you in as the workspace owner. Use it to add the first people, then sign in with your own account.'
        : 'Use the email and password your admin set up for you.'}</p>
      <form onSubmit={async (event) => {
        event.preventDefault();
        setBusy(true); setError('');
        try {
          onSignedIn(await signIn(useToken ? { token } : { email, password }));
        } catch (e) {
          const err = e as ApiError;
          setError(err.status === 401 ? (useToken ? 'That token does not open a workspace. Check it and try again.' : 'Email or password is wrong.') : err.message);
        } finally { setBusy(false); }
      }}>
        {useToken ? (
          <label className="field">Workspace token<input id="workspace-token" type="password" value={token} onChange={(e) => setToken(e.target.value)} required autoComplete="off" /></label>
        ) : (
          <>
            <label className="field">Email<input id="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="username" /></label>
            <label className="field">Password<input id="password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} required autoComplete="current-password" /></label>
          </>
        )}
        <button className="btn" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
        {error && <ErrorBox message={error} />}
      </form>
      <div className="switch">
        {tokenAllowed && <button className="linkish" onClick={() => { setUseToken(!useToken); setError(''); }}>{useToken ? 'Sign in with email instead' : 'Sign in with a workspace token instead'}</button>}
        {onCancel && <button className="linkish" onClick={onCancel}>Back to the demo</button>}
      </div>
    </main>
  );
}

function Shell({ session, onSignIn, onSignedOut }: { session: Session; onSignIn: () => void; onSignedOut: () => void }) {
  const actor = session.actor ?? DEMO_ACTOR;
  const [route, go] = useRoute();
  const [waiting, setWaiting] = useState(0);
  const [menu, setMenu] = useState(false);
  useEffect(() => setMenu(false), [route]);
  const ai = session.features ?? NO_AI;
  const refreshCount = useCallback(() => {
    fetchSavedReconciliations().then((r) => setWaiting(r.filter((x) => needsYou(x.status, canDecide(actor))).length)).catch(() => undefined);
  }, [actor]);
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
  else if (route === '/people' && actor.role === 'admin') page = <People />;
  else if (route === '/account' && actor.kind === 'user') page = <Account />;
  else page = <Dashboard go={go} />;

  return (
    <div className="app">
      <aside className={`side${menu ? ' open' : ''}`}>
        <div className="brand"><img src="/semakbelian-logo.png" alt="SemakBelian" />
          <button className="menu-toggle" aria-expanded={menu} aria-controls="side-menu" onClick={() => setMenu(!menu)}>
            {menu ? 'Close' : waiting ? `Menu (${waiting} to review)` : 'Menu'}</button></div>
        <div id="side-menu" className="side-menu">
        <div className="org"><b>{session.authRequired ? session.workspace : 'Demo workspace'}</b>{session.authRequired ? 'Finance workspace' : 'Data is cleared when the server restarts'}</div>
        <nav className="nav" aria-label="Main">{link('/', 'dashboard', 'Dashboard')}</nav>
        <nav className="nav" aria-label="Procurement"><h4>Procurement</h4>
          {link('/check', 'check', 'Check a delivery')}
          {link('/review', 'review', 'To review', waiting)}
          {link('/all', 'all', 'All reconciliations')}
        </nav>
        <nav className="nav" aria-label="Cost intelligence"><h4>Cost intelligence</h4>{link('/prices', 'prices', 'Prices and savings')}</nav>
        <nav className="nav" aria-label="Agents"><h4>Agents</h4>{link('/agents', 'agents', 'Agent activity')}</nav>
        {actor.role === 'admin' && <nav className="nav" aria-label="Workspace"><h4>Workspace</h4>{link('/people', 'people', 'People')}</nav>}
        <div className="foot">
          {!session.authRequired && <span>Synthetic sample data only</span>}
          <div className="me">
            <b>{actor.name}</b>
            <span>{ROLE_LABELS[actor.role]}{actor.branches ? `, ${actor.branches.join(', ')}` : ''}</span>
          </div>
          {actor.kind === 'user' && <a href="#/account">Your password</a>}
          {actor.kind === 'demo'
            ? <button className="linkish" onClick={onSignIn}>Sign in with an account</button>
            : <button className="linkish" onClick={signOut}>Sign out</button>}
        </div>
        </div>
      </aside>
      <main>{page}</main>
    </div>
  );
}
