import { useEffect, useState } from 'react';
import { api } from '../api/client.js';
import { money, shortDate, PERIOD_LABELS } from '../lib/format.js';

const Row = ({ label, children }) => (
  <div><dt>{label}</dt><dd>{children || '—'}</dd></div>
);

export function Overview({ member: m }) {
  const ms = m.membership;
  return (
    <div className="card">
      <dl className="kv">
        <Row label="Phone">{m.phone}</Row>
        <Row label="Gender">{m.gender === 'male' ? 'Male' : 'Female'}</Row>
        <Row label="Son / daughter / wife of">{m.relativeName}</Row>
        <Row label="CNIC">{m.nic}</Row>
        <Row label="Address">{m.address}</Row>
        <Row label="Height">{m.heightCm ? `${m.heightCm} cm` : null}</Row>
        <Row label="Weight">{m.weightKg ? `${m.weightKg} kg` : null}</Row>
        <Row label="Joined">{shortDate(m.joinDate)}</Row>
        <Row label="Package">{ms?.packageName}</Row>
        <Row label="Trainer">{ms?.trainerName}</Row>
        <Row label="Expires">{ms?.expiryDate ? shortDate(ms.expiryDate) : 'Not paid yet'}</Row>
      </dl>
    </div>
  );
}

export function MembershipTab({ member: m }) {
  const ms = m.membership;
  if (!ms) return <p className="empty">No membership.</p>;
  return (
    <div className="card">
      <dl className="kv">
        <Row label="Package">{ms.packageName}</Row>
        <Row label="Period">{PERIOD_LABELS[ms.packagePeriod]}</Row>
        <Row label="Started">{shortDate(ms.startDate)}</Row>
        <Row label="Expires">{ms.expiryDate ? shortDate(ms.expiryDate) : 'Not paid yet'}</Row>
        <Row label="Admission fee">{money(ms.admissionFee)}</Row>
        <Row label="Monthly fee">{money(ms.monthlyFee)}</Row>
        <Row label="Trainer fee">{money(ms.trainerFee)}</Row>
        <Row label="Trainer commission">{`${ms.trainerCommissionPct}%`}</Row>
      </dl>
    </div>
  );
}

export const Placeholder = ({ text }) => <p className="empty">{text}</p>;

export function NotesTab({ memberId }) {
  const [notes, setNotes] = useState(null);
  const [text, setText] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    api(`/members/${memberId}/notes`).then((d) => setNotes(d.notes)).catch((e) => setError(e.message));
  }, [memberId]);

  async function add(e) {
    e.preventDefault();
    setError('');
    try {
      const d = await api(`/members/${memberId}/notes`, { method: 'POST', body: { text } });
      setNotes(d.notes);
      setText('');
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <div className="card">
      {error && <p className="error">{error}</p>}
      <form onSubmit={add}>
        <label className="field"><span>New note</span>
          <textarea className="input" rows={3} value={text} onChange={(e) => setText(e.target.value)} />
        </label>
        <button className="btn btn-sm" type="submit" disabled={!text.trim()}>Add note</button>
      </form>
      {notes?.map((n) => (
        <div className="note" key={n.id}>
          <div>{n.text}</div>
          <small>{n.author} · {shortDate(n.createdAt)}</small>
        </div>
      ))}
      {notes && notes.length === 0 && <p className="empty">No notes yet.</p>}
    </div>
  );
}

export function ActivityTab({ memberId }) {
  const [rows, setRows] = useState(null);
  useEffect(() => {
    api(`/members/${memberId}/audit`).then((d) => setRows(d.audit)).catch(() => setRows([]));
  }, [memberId]);
  return (
    <div className="table-wrap">
      <table className="table">
        <thead><tr><th>When</th><th>Action</th><th>By</th></tr></thead>
        <tbody>
          {rows?.map((a) => (
            <tr key={a.id}><td>{shortDate(a.createdAt)}</td><td>{a.action}</td><td>{a.actor || 'system'}</td></tr>
          ))}
        </tbody>
      </table>
      {rows && rows.length === 0 && <p className="empty">Nothing recorded yet.</p>}
    </div>
  );
}
