import { useEffect, useState } from 'react';
import { addPerson, changeOwnPassword, fetchPeople, updatePerson, type Person } from '../services/api';
import { ROLE_LABELS, useActor, type Role } from '../session';
import { ErrorBox } from '../ui';
import './pages.css';

const ROLE_HELP: Record<Role, string> = {
  admin: 'Everything, and manages people.',
  finance: 'Checks deliveries and approves or holds invoices for every branch.',
  branch_manager: 'Checks deliveries for their own branches. Cannot approve or hold.',
};

/** A first password that is easy to read out: no 0/O or 1/l. */
function newPassword() {
  const letters = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return Array.from(crypto.getRandomValues(new Uint8Array(14)), (b) => letters[b % letters.length]).join('');
}

const branchList = (text: string) => text.split(',').map((b) => b.trim()).filter(Boolean);

/** Admins add people, set their role and branches, reset passwords and disable accounts. */
export function People() {
  const me = useActor();
  const [people, setPeople] = useState<Person[] | null>(null);
  const [error, setError] = useState('');
  const [shown, setShown] = useState<{ name: string; password: string } | null>(null);
  useEffect(() => { fetchPeople().then(setPeople).catch((e: Error) => setError(e.message)); }, []);

  const change = async (person: Person, body: Parameters<typeof updatePerson>[1]) => {
    setError('');
    try { setPeople(await updatePerson(person.id, body)); return true; } catch (e) { setError((e as Error).message); return false; }
  };
  const reset = async (person: Person) => {
    const password = newPassword();
    if (await change(person, { password })) setShown({ name: person.name, password });
  };

  if (!people) return error ? <ErrorBox message={error} /> : <p className="soft">Loading…</p>;
  return (
    <>
      <h2 className="section-title">People</h2>
      <p className="lede">Everyone who signs in has their own account, so each approval and correction shows who made it.</p>
      {shown && (
        <div className="notice handover">
          New password for <b>{shown.name}</b>: <code className="typed">{shown.password}</code>. Give it to them in person or by phone; it is not shown again.
          They can change it after signing in. <button className="linkish" onClick={() => setShown(null)}>Done</button>
        </div>
      )}
      {error && <ErrorBox message={error} />}
      <div className="two-cols">
        <div>
          <h2>{people.length === 0 ? 'Accounts' : people.length === 1 ? '1 person' : `${people.length} people`}</h2>
          {people.length === 0 ? <p className="empty">No accounts yet. Add the first person with the form.</p> : (
            <div className="people ruled">
              {people.map((p) => <PersonRow key={p.id} person={p} self={me.email === p.email} onChange={(body) => change(p, body)} onReset={() => reset(p)} />)}
            </div>
          )}
        </div>
        <div className="aside">
          <AddPerson onAdded={(list, name, password) => { setPeople(list); setShown({ name, password }); }} />
        </div>
      </div>
    </>
  );
}

function PersonRow({ person, self, onChange, onReset }: { person: Person; self: boolean; onChange: (body: Parameters<typeof updatePerson>[1]) => Promise<boolean>; onReset: () => void }) {
  const [role, setRole] = useState<Role>(person.role);
  const [branches, setBranches] = useState(person.branches.join(', '));
  const [busy, setBusy] = useState(false);
  const run = async (work: () => Promise<unknown>) => { setBusy(true); await work(); setBusy(false); };
  useEffect(() => { setRole(person.role); setBranches(person.branches.join(', ')); }, [person]);
  // Becoming a branch manager needs branches first, so that change waits for Save.
  const pending = role !== person.role || (role === 'branch_manager' && branches.trim() !== person.branches.join(', '));
  const save = () => void run(() => onChange(role === 'branch_manager' ? { role, branches: branchList(branches) } : { role }));
  return (
    <div className={`person${person.disabled ? ' off' : ''}`}>
      <div className="who">
        <b>{person.name}{self && <span className="soft small"> (you)</span>}</b>
        <span className="soft small">{person.email}{person.disabled && ' · Disabled'}</span>
      </div>
      <label className="small">Role
        <select value={role} disabled={busy || self} aria-label={`Role of ${person.name}`} onChange={(e) => {
          const next = e.target.value as Role;
          setRole(next);
          if (next !== 'branch_manager') void run(() => onChange({ role: next }));
        }}>
          {(Object.keys(ROLE_LABELS) as Role[]).map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
        </select>
      </label>
      {role === 'branch_manager' ? (
        <form className="branches small" onSubmit={(e) => { e.preventDefault(); if (branchList(branches).length) save(); }}>
          <label>Branches<input value={branches} onChange={(e) => setBranches(e.target.value)} placeholder="Subang, Sri Petaling" aria-label={`Branches of ${person.name}`} /></label>
          {pending && <button className="linkish" disabled={busy || !branchList(branches).length}>Save</button>}
        </form>
      ) : <span className="soft small branches">All branches</span>}
      <div className="row-acts small">
        <button className="linkish" disabled={busy} onClick={() => void run(async () => onReset())}>New password</button>
        {!self && <button className="linkish" disabled={busy} onClick={() => void run(() => onChange({ disabled: !person.disabled }))}>{person.disabled ? 'Enable' : 'Disable'}</button>}
      </div>
    </div>
  );
}

function AddPerson({ onAdded }: { onAdded: (people: Person[], name: string, password: string) => void }) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<Role>('finance');
  const [branches, setBranches] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return (
    <section>
      <h2>Add a person</h2>
      <form className="add-person" onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true); setError('');
        const password = newPassword();
        try {
          const list = await addPerson({ name, email, role, branches: role === 'branch_manager' ? branchList(branches) : [], password });
          onAdded(list, name.trim(), password);
          setName(''); setEmail(''); setBranches('');
        } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
      }}>
        <label className="field">Name<input value={name} onChange={(e) => setName(e.target.value)} required maxLength={80} placeholder="Aisyah Rahman" /></label>
        <label className="field">Email<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required placeholder="aisyah@restoran.my" /></label>
        <fieldset className="roles">
          <legend className="small soft">Role</legend>
          {(Object.keys(ROLE_LABELS) as Role[]).map((r) => (
            <label key={r} className="role-opt"><input type="radio" name="role" checked={role === r} onChange={() => setRole(r)} />
              <span><b>{ROLE_LABELS[r]}</b><span className="soft small">{ROLE_HELP[r]}</span></span></label>
          ))}
        </fieldset>
        {role === 'branch_manager' && (
          <label className="field">Branches, separated by commas<input value={branches} onChange={(e) => setBranches(e.target.value)} required placeholder="Subang, Sri Petaling" /></label>
        )}
        <button className="btn" disabled={busy || (role === 'branch_manager' && !branchList(branches).length)}>{busy ? 'Adding…' : 'Add and create a first password'}</button>
        {error && <ErrorBox message={error} />}
      </form>
    </section>
  );
}

/** A signed-in person changes their own password. */
export function Account() {
  const me = useActor();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  return (
    <>
      <h2 className="section-title">Your account</h2>
      <p className="lede">{me.name}, {me.email}. {ROLE_LABELS[me.role]}{me.branches ? ` for ${me.branches.join(', ')}` : ''}.</p>
      <section className="account">
        <h2>Change your password</h2>
        <form className="add-person" onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true); setError(''); setDone(false);
          try { await changeOwnPassword(current, next); setDone(true); setCurrent(''); setNext(''); }
          catch (err) { setError((err as Error).message); } finally { setBusy(false); }
        }}>
          <label className="field">Current password<input type="password" value={current} onChange={(e) => setCurrent(e.target.value)} required autoComplete="current-password" /></label>
          <label className="field">New password, at least 10 characters<input type="password" value={next} onChange={(e) => setNext(e.target.value)} required minLength={10} maxLength={200} autoComplete="new-password" /></label>
          <button className="btn" disabled={busy}>{busy ? 'Saving…' : 'Change password'}</button>
          {done && <p className="notice">Password changed. Your other devices are signed out.</p>}
          {error && <ErrorBox message={error} />}
        </form>
      </section>
    </>
  );
}
