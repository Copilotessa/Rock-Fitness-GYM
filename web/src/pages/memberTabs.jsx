import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client.js';
import { useAuth } from '../auth/AuthContext.jsx';
import FeeDialog from '../components/FeeDialog.jsx';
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
  const { user } = useAuth();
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
        {user?.role === 'owner' && <Row label="Trainer commission">{`${ms.trainerCommissionPct}%`}</Row>}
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

export function AttendanceTab({ memberId, deviceUserId }) {
  const [rows, setRows] = useState(null);
  const [enrolling, setEnrolling] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    api(`/attendance/member/${memberId}`).then(setRows).catch((e) => setError(e.message));
  }, [memberId]);

  async function enroll() {
    if (deviceUserId && !window.confirm('This member already has a fingerprint slot. Re-enroll and overwrite it?')) {
      return;
    }
    setEnrolling(true);
    setError('');
    try {
      await api(`/members/${memberId}/enroll-fingerprint`, { method: 'POST' });
      window.alert('Enrolled. Now go to the K50 device itself (User Mgmt menu) to scan the fingerprint.');
    } catch (err) {
      setError(err.message);
    } finally {
      setEnrolling(false);
    }
  }

  return (
    <div className="card">
      {error && <p className="error">{error}</p>}
      <button className="btn btn-sm" onClick={enroll} disabled={enrolling}>
        {enrolling ? 'Enrolling…' : deviceUserId ? 'Re-enroll fingerprint' : 'Enroll fingerprint'}
      </button>
      <div className="table-wrap" style={{ marginTop: '1rem' }}>
        <table className="table">
          <thead><tr><th>Date</th><th>Time</th></tr></thead>
          <tbody>
            {rows?.map((r) => (
              <tr key={r.id}>
                <td>{shortDate(r.checkedInAt)}</td>
                <td>{new Date(r.checkedInAt).toLocaleTimeString()}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {rows && rows.length === 0 && <p className="empty">No check-ins yet.</p>}
      </div>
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

export function FeesTab({ memberId, memberName, onChanged }) {
  const { user } = useAuth();
  const isOwner = user?.role === 'owner';
  const [data, setData] = useState(null);
  const [ticking, setTicking] = useState(false);
  const [error, setError] = useState('');

  const load = () => api(`/fees/members/${memberId}`).then(setData).catch((e) => setError(e.message));
  useEffect(() => { load(); }, [memberId]); // eslint-disable-line react-hooks/exhaustive-deps

  const changed = async () => { await load(); onChanged?.(); };

  async function reverse(p) {
    const reason = window.prompt(`Reverse ${p.receiptNo}? Give a reason.`);
    if (reason === null) return;
    setError('');
    try {
      await api(`/fees/payments/${p.id}/reverse`, { method: 'POST', body: { reason } });
      await changed();
    } catch (err) { setError(err.message); }
  }

  async function payBalance() {
    const input = window.prompt(`Amount received (owed: ${money(data.outstanding)})`, String(data.outstanding));
    if (input === null) return;
    setError('');
    try {
      await api(`/fees/members/${memberId}/collect-balance`, { method: 'POST', body: { paid: Number(input) } });
      await changed();
    } catch (err) { setError(err.message); }
  }

  return (
    <>
      {error && <p className="error">{error}</p>}
      <div className="card" style={{ marginBottom: '1rem', display: 'flex', gap: '1rem', alignItems: 'center', flexWrap: 'wrap' }}>
        <div style={{ flex: 1 }}>
          <strong>{data && data.outstanding > 0 ? `${money(data.outstanding)} owed` : 'No balance owed'}</strong>
        </div>
        {data && data.outstanding > 0 && <button className="btn btn-ghost btn-sm" onClick={payBalance}>Collect balance</button>}
        <button className="btn btn-sm" onClick={() => setTicking(true)}>Tick paid</button>
      </div>

      <div className="table-wrap">
        <table className="table">
          <thead><tr><th>Receipt</th><th>Date</th><th>Account</th><th className="num">Due</th><th className="num">Paid</th><th>Status</th><th /></tr></thead>
          <tbody>
            {data?.payments.map((p) => (
              <tr key={p.id}>
                <td><Link to={`/fees/receipt/${p.id}`}>{p.receiptNo}</Link></td>
                <td>{shortDate(p.paidOn)}</td>
                <td>{p.accountName}</td>
                <td className="num">{money(p.amountDue)}</td>
                <td className="num">{money(p.paid)}</td>
                <td>{p.reversed ? 'Reversed' : p.kind === 'balance' ? 'Balance payment' : p.balance > 0 ? `Owes ${money(p.balance)}` : 'Paid'}</td>
                <td className="num">
                  {isOwner && !p.reversed && <button className="btn btn-danger btn-sm" onClick={() => reverse(p)}>Reverse</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {data && data.payments.length === 0 && <p className="empty">No payments yet. Tick the first fee when the member pays.</p>}
      </div>

      {ticking && (
        <FeeDialog
          memberId={memberId}
          memberName={memberName}
          onClose={() => setTicking(false)}
          onDone={async () => { setTicking(false); await changed(); }}
        />
      )}
    </>
  );
}
