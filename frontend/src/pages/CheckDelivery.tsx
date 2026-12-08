import { useRef, useState } from 'react';
import { uploadDocuments, type DocumentRole, type ExtraRole } from '../services/api';
import { ErrorBox, ROLE_NAMES } from '../ui';
import { useActor } from '../session';
import './pages.css';

const PURPOSE: Record<DocumentRole, string> = {
  po: 'What you ordered, at the agreed price',
  do: 'What arrived and was signed for',
  invoice: 'What the supplier wants you to pay',
  do2: 'The rest of the order, delivered on another trip',
  do3: 'A third trip for the same order',
  return: 'Goods you sent back, such as damaged or expired stock',
  credit: 'What the supplier takes off this invoice',
};
const DROP: Record<DocumentRole, string> = { po: 'PO', do: 'DO', invoice: 'invoice', do2: 'second DO', do3: 'third DO', return: 'return note', credit: 'credit note' };
const ADD: Record<ExtraRole, string> = { do2: 'a second delivery order', do3: 'a third delivery order', return: 'a return note', credit: 'a credit note' };

function Slot({ role, file, onFile, onDrop }: { role: DocumentRole; file?: File; onFile: (file?: File) => void; onDrop?: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  return (
    <div className={`slot ${file ? `paper ${role}` : `vacant ${role}${over ? ' over' : ''}`}`}
      onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); onFile(e.dataTransfer.files[0]); }}>
      <h3>{role === 'do' ? 'Signed delivery order' : ROLE_NAMES[role]}</h3>
      <p className="for">{PURPOSE[role]}</p>
      <input ref={input} type="file" accept="application/pdf,image/jpeg,image/png" hidden aria-label={ROLE_NAMES[role]}
        onChange={(e) => onFile(e.target.files?.[0])} />
      {file ? (
        <div className="got typed"><b>{file.name}</b>{file.type.startsWith('image/') ? 'photo' : 'PDF'}, {(file.size / 1024 / 1024).toFixed(1)} MB{' '}
          <span className="ok">Ready</span> <button className="linkish" onClick={() => onFile(undefined)}>Remove</button></div>
      ) : (
        <div className="drop"><b>Drop the {DROP[role]} here</b>
          <button className="btn plain" onClick={() => input.current?.click()}>Choose a file</button>
          <span>PDF, JPG or PNG up to 10 MB. A phone photo works.</span>
          {onDrop && <button className="linkish small" onClick={onDrop}>Not needed</button>}</div>
      )}
    </div>
  );
}

export function CheckDelivery({ persistent, go }: { persistent: boolean; go: (path: string) => void }) {
  const [files, setFiles] = useState<Partial<Record<DocumentRole, File>>>({});
  const actor = useActor();
  const own = actor.branches;
  const [branchId, setBranchId] = useState(own?.length === 1 ? own[0] : '');
  const [supplierId, setSupplierId] = useState('');
  const [extras, setExtras] = useState<ExtraRole[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const canAdd = (Object.keys(ADD) as ExtraRole[]).filter((role) => !extras.includes(role) && (role !== 'do3' || extras.includes('do2')));
  const dropExtra = (role: ExtraRole) => {
    setExtras((list) => list.filter((r) => r !== role && !(role === 'do2' && r === 'do3')));
    setFiles((prev) => ({ ...prev, [role]: undefined, ...(role === 'do2' ? { do3: undefined } : {}) }));
  };
  const missing = (['po', 'do', 'invoice'] as const).filter((r) => !files[r]);
  const needsCodes = (persistent && (!branchId.trim() || !supplierId.trim())) || (Boolean(own) && !branchId);
  const start = async () => {
    setBusy(true); setError('');
    try {
      const res = await uploadDocuments(files, { branchId: branchId.trim(), supplierId: supplierId.trim() });
      go('/r/' + res.reconciliationId);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <>
      <h1>Check a delivery</h1>
      <p className="lede">Add the purchase order, the signed delivery order and the supplier's invoice for one purchase. SemakBelian reads all three, matches each line and shows you anything that does not add up.</p>
      <div className="two-cols upload-cols">
        <div>
          {(
            <div className="fields">
              {own ? (
                <label className="field">Branch<select value={branchId} onChange={(e) => setBranchId(e.target.value)} aria-label="Branch">
                  {own.length > 1 && <option value="">Choose your branch</option>}
                  {own.map((b) => <option key={b} value={b}>{b}</option>)}
                </select></label>
              ) : <label className="field"><span>Branch{!persistent && <span className="opt"> (optional in the demo)</span>}</span><input value={branchId} onChange={(e) => setBranchId(e.target.value)} maxLength={80} placeholder="Subang" /></label>}
              {<label className="field"><span>Supplier{!persistent && <span className="opt"> (optional in the demo)</span>}</span><input value={supplierId} onChange={(e) => setSupplierId(e.target.value)} maxLength={80} placeholder="ABC Supplies" /></label>}
            </div>
          )}
          <div className="slots">
            {(['po', 'do', 'invoice'] as const).map((role) => (
              <Slot key={role} role={role} file={files[role]} onFile={(file) => setFiles((prev) => ({ ...prev, [role]: file }))} />
            ))}
          </div>
          {extras.length > 0 && (
            <div className="slots extra">
              {extras.map((role) => (
                <Slot key={role} role={role} file={files[role]} onFile={(file) => setFiles((prev) => ({ ...prev, [role]: file }))} onDrop={() => dropExtra(role)} />
              ))}
            </div>
          )}
          {canAdd.length > 0 && (
            <p className="add-docs small">Delivered in several trips, sent goods back, or got a credit note? Add{' '}
              {canAdd.map((role, i) => <span key={role}>{i > 0 && (i === canAdd.length - 1 ? ' or ' : ', ')}<button className="linkish" onClick={() => setExtras((list) => [...list, role])}>{ADD[role]}</button></span>)}.
            </p>
          )}
          <div className="go-row">
            <button className="btn" disabled={busy || missing.length > 0 || needsCodes} onClick={start}>{busy ? 'Reading the documents…' : `Check the ${extras.some((r) => files[r]) ? 'documents' : 'three documents'}`}</button>
            <span className="soft small">{busy ? 'Scans and photos can take a few seconds.'
              : missing.length ? `Add the ${missing.map((r) => (r === 'po' ? 'purchase order' : r === 'do' ? 'delivery order' : 'invoice')).join(' and ')} to start.`
              : needsCodes ? 'Enter the branch and supplier.' : 'Ready to check.'}</span>
          </div>
          {error && <div style={{ marginTop: 14 }}><ErrorBox message={error} /></div>}
        </div>
        <div className="steps">
          <h2>What happens next</h2>
          <ol>
            <li><span>The Document Agent reads each file<small>PDF text directly; photos and scans with ILMU vision. You can correct any line it read.</small></span></li>
            <li><span>The Audit Agent matches every line<small>Quantities and prices are compared by fixed rules. AI never sets an amount.</small></span></li>
            <li><span>You approve, or hold and ask the supplier<small>Only approved prices go into your price history.</small></span></li>
          </ol>
        </div>
      </div>
    </>
  );
}
