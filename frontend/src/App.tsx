import { useCallback, useEffect, useState } from 'react';
import { ApiError, fetchDashboard, fetchSavedReconciliations, signIn, type AiFeatures, type DashboardAlert } from './services/api';
import { AlertList } from './alerts';
import { ActorContext, canDecide, ROLE_LABELS, type Actor, type Session } from './session';
import { ErrorBox, needsYou } from './ui';
import { Dashboard } from './pages/Dashboard';
import { CheckDelivery } from './pages/CheckDelivery';
import { ReconciliationList } from './pages/ReconciliationList';
import { Reconciliation } from './pages/Reconciliation';
import { AgentActivity, Prices } from './pages/Insights';
import { Account, People } from './pages/People';
import { AgentsIcon, BellIcon, ChevronIcon, DashboardIcon, ReportsIcon, SavingsIcon, SettingsIcon } from './icons';

const NO_AI: AiFeatures = { aiPairing: false, aiNarrative: false, aiInsights: false, aiVision: false };

/** Routes live in the hash (#/document, #/r/<id>), so the server needs no route config and links survive a reload. */
/** Addresses from before the agent-based navigation, kept working. */
const MOVED: Record<string, string> = {
  '/check': '/document', '/review': '/audit', '/all': '/audit/all', '/prices': '/intelligence',
  '/agents': '/activity', '/people': '/settings', '/account': '/settings',
};

function useRoute() {
  const read = () => {
    const path = window.location.hash.replace(/^#/, '') || '/';
    const moved = MOVED[path];
    if (moved) window.history.replaceState(null, '', '#' + moved);
    return moved ?? path;
  };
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
  const recId = /^\/r\/([0-9a-f-]{36})$/i.exec(route)?.[1];
  const section = recId ? 'audit' : route.split('/')[1] || 'dashboard';
  const inAgents = ['document', 'audit', 'intelligence', 'activity'].includes(section);
  const [agentsOpen, setAgentsOpen] = useState(true);
  useEffect(() => { setMenu(false); if (inAgents) setAgentsOpen(true); }, [route, inAgents]);
  const ai = session.features ?? NO_AI;
  const refreshCount = useCallback(() => {
    fetchSavedReconciliations().then((r) => setWaiting(r.filter((x) => needsYou(x.status, canDecide(actor))).length)).catch(() => undefined);
  }, [actor]);
  useEffect(refreshCount, [refreshCount, route]);
  const signOut = async () => { await fetch('/api/v1/session', { method: 'DELETE' }).catch(() => undefined); onSignedOut(); };

  const item = (path: string, key: string, label: string, icon: React.ReactNode) => (
    <a href={'#' + path} className={`nav-item${section === key ? ' on' : ''}`} aria-current={section === key ? 'page' : undefined}>{icon}<span>{label}</span></a>
  );
  const sub = (path: string, key: string, label: string, hint: string, count?: number) => (
    <a href={'#' + path} className={`nav-sub${section === key ? ' on' : ''}`} aria-current={section === key ? 'page' : undefined}>
      <span><b>{label}</b><small>{hint}</small></span>{count ? <span className="n" aria-label={`${count} to review`}>{count}</span> : null}
    </a>
  );

  let page;
  if (recId) page = <Reconciliation key={recId} id={recId} aiPairing={ai.aiPairing} aiNarrative={ai.aiNarrative} onChanged={refreshCount} />;
  else if (route === '/document') page = <CheckDelivery persistent={session.authRequired} go={go} />;
  else if (route === '/audit') page = <ReconciliationList mode="review" go={go} />;
  else if (route === '/audit/all') page = <ReconciliationList mode="all" go={go} />;
  else if (route === '/intelligence') page = <Prices aiInsights={ai.aiInsights} />;
  else if (route === '/activity') page = <AgentActivity go={go} />;
  else if (route === '/savings') page = <Soon title="Cost saving and negotiation" />;
  else if (route === '/reports') page = <Soon title="Reports" />;
  else if (route === '/settings') page = <Settings actor={actor} />;
  else page = <Dashboard go={go} />;

  const initials = actor.name.split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase();
  return (
    <div className="app">
      <aside className={`side${menu ? ' open' : ''}`}>
        <div className="brand"><a href="#/" aria-label="SemakBelian, dashboard"><img src="/semakbelian-logo-light.png" alt="SemakBelian" /></a>
          <button className="menu-toggle" aria-expanded={menu} aria-controls="side-menu" onClick={() => setMenu(!menu)}>
            {menu ? 'Close' : waiting ? `Menu (${waiting})` : 'Menu'}</button></div>
        <div id="side-menu" className="side-menu">
          <nav className="nav" aria-label="Main">
            {item('/', 'dashboard', 'Dashboard', <DashboardIcon />)}
            <button className={`nav-item group${inAgents ? ' within' : ''}`} aria-expanded={agentsOpen} aria-controls="agents-menu" onClick={() => setAgentsOpen(!agentsOpen)}>
              <AgentsIcon /><span>Agents</span><span className={`chev${agentsOpen ? ' up' : ''}`}><ChevronIcon /></span>
            </button>
            <div id="agents-menu" className="nav-subs" hidden={!agentsOpen}>
              {sub('/document', 'document', 'Document Agent', 'Reads your documents')}
              {sub('/audit', 'audit', 'Audit Agent', 'Checks and approves', waiting)}
              {sub('/intelligence', 'intelligence', 'Intelligence Agent', 'Watches prices')}
              {sub('/activity', 'activity', 'Activity Centre', 'What the agents did')}
            </div>
            {item('/savings', 'savings', 'Cost saving', <SavingsIcon />)}
            {item('/reports', 'reports', 'Reports', <ReportsIcon />)}
            {item('/settings', 'settings', 'Settings', <SettingsIcon />)}
          </nav>
          <div className="foot">
            <div className="me"><b>{actor.name}</b><span>{ROLE_LABELS[actor.role]}{actor.branches ? `, ${actor.branches.join(', ')}` : ''}</span></div>
            {actor.kind === 'demo'
              ? <button className="linkish" onClick={onSignIn}>Sign in with an account</button>
              : <button className="linkish" onClick={signOut}>Sign out</button>}
          </div>
        </div>
      </aside>
      <div className="content">
        <header className="topbar">
          <div className="ws"><b>{session.authRequired ? session.workspace : 'Demo workspace'}</b>
            {!session.authRequired && <span className="chip">Sample data, reset daily</span>}</div>
          <div className="top-tools">
            <Bell route={route} />
            <a className="avatar" href="#/settings" title={`${actor.name}, ${ROLE_LABELS[actor.role]}`} aria-label="Settings">{initials}</a>
          </div>
        </header>
        <main>{page}</main>
      </div>
    </div>
  );
}

/** The bell lists the dashboard's alerts; its number is how many there are. */
function Bell({ route }: { route: string }) {
  const [alerts, setAlerts] = useState<DashboardAlert[]>([]);
  const [open, setOpen] = useState(false);
  useEffect(() => { fetchDashboard().then((d) => setAlerts(d.alerts)).catch(() => undefined); setOpen(false); }, [route]);
  useEffect(() => {
    if (!open) return;
    const close = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [open]);
  return (
    <div className="bell-wrap">
      <button className="bell" aria-expanded={open} aria-controls="alerts-pop" aria-label={alerts.length ? `${alerts.length} alerts` : 'No alerts'} onClick={() => setOpen(!open)}>
        <BellIcon />{alerts.length > 0 && <span className="dot">{alerts.length}</span>}
      </button>
      {open && (
        <div id="alerts-pop" className="pop" role="dialog" aria-label="Alerts">
          <div className="pop-head"><b>Alerts</b><button className="linkish" onClick={() => setOpen(false)}>Close</button></div>
          <AlertList alerts={alerts} />
        </div>
      )}
    </div>
  );
}

function Soon({ title }: { title: string }) {
  return <><h1>{title}</h1><p className="lede">This page is being built.</p></>;
}

/** People (admins) and the signed-in person's password. */
function Settings({ actor }: { actor: Actor }) {
  return (
    <>
      <h1>Settings</h1>
      {actor.role === 'admin' && <People />}
      {actor.kind === 'user' && <Account />}
      {actor.role !== 'admin' && actor.kind !== 'user' && <p className="lede">Nothing to set here.</p>}
    </>
  );
}
