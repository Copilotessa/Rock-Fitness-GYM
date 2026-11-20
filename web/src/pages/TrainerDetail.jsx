import { useEffect, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { api } from '../api/client.js';
import { useAuth } from '../auth/AuthContext.jsx';
import PageHeader from '../components/PageHeader.jsx';
import StatCard from '../components/StatCard.jsx';
import StatusBadge from '../components/StatusBadge.jsx';
import { money, shortDate } from '../lib/format.js';

const pad = (n) => String(n).padStart(2, '0');
const today = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const monthStart = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-01`; };

const KINDS = { cycle: 'Membership fee', balance: 'Balance payment' };
const kindLabel = (k) => KINDS[k] ?? (k ? k.charAt(0).toUpperCase() + k.slice(1).replace(/_/g, ' ') : '');

export default function TrainerDetail() {
  const { id } = useParams();
  const { user } = useAuth();
  const isOwner = user?.role === 'owner';
  const [range, setRange] = useState({ from: monthStart(), to: today() });
  const [trainer, setTrainer] = useState(null);
  const [members, setMembers] = useState(null);
  const [payments, setPayments] = useState(null);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState('');

  // Owner: one call returns profile, members and commission. Staff: no commission (owner-only, would 403).
  useEffect(() => {
    let live = true;
    setError('');
    if (isOwner) {
      api(`/trainers/${id}/commission?from=${range.from}&to=${range.to}`)
        .then((d) => {
          if (!live) return;
          setTrainer(d.trainer); setMembers(d.members); setPayments(d.payments); setTotal(d.total);
        })
        .catch((e) => live && setError(e.message));
    }
    return () => { live = false; };
  }, [id, isOwner, range]);

  useEffect(() => {
    if (isOwner) return undefined;
    let live = true;
    api(`/trainers/${id}`).then((d) => live && setTrainer(d.trainer)).catch((e) => live && setError(e.message));
    api(`/members?trainerId=${id}&limit=500`)
      .then((d) => live && setMembers(d.members.map((m) => ({ id: m.id, name: m.name, code: m.memberCode, status: m.status }))))
      .catch((e) => live && setError(e.message));
    return () => { live = false; };
  }, [id, isOwner]);

  if (!trainer) return error ? <p className="error">{error}</p> : <p className="page-sub">Loading…</p>;

  const collected = (payments ?? []).reduce((s, p) => s + p.paid, 0);
  const sub = [trainer.phone || 'No phone', trainer.isGymTrainer && 'Gym trainer', trainer.isPersonalTrainer && 'Personal trainer', trainer.status === 'active' ? 'Active' : 'Inactive']
    .filter(Boolean).join(' · ');

  return (
    <>
      <PageHeader title={trainer.name} sub={sub} back={{ to: '/trainers', label: 'Trainers' }} />
      {error && <p className="error">{error}</p>}

      {isOwner && (
        <div className="stat-strip stat-board">
          <StatCard lead label="Commission in this period" value={money(total)} />
          <StatCard label="Members" value={members ? members.length : '—'} />
          <StatCard label="Collected in this period" value={money(collected)} />
        </div>
      )}

      <h2 className="form-section">Members</h2>
      <div className="table-wrap">
        <table className="table">
          <thead><tr><th>Code</th><th>Name</th><th>Status</th></tr></thead>
          <tbody>
            {members?.map((m) => (
              <tr key={m.id}>
                <td className="code">{m.code}</td>
                <td><Link to={`/members/${m.id}`}>{m.name}</Link></td>
                <td><StatusBadge status={m.status} /></td>
              </tr>
            ))}
          </tbody>
        </table>
        {members && members.length === 0 && <p className="empty">No members assigned to this trainer.</p>}
      </div>

      {isOwner && (
        <>
          <h2 className="form-section">Commission history</h2>
          <div className="form-grid report-range">
            <label className="field"><span>From</span>
              <input className="input" type="date" value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} />
            </label>
            <label className="field"><span>To</span>
              <input className="input" type="date" value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} />
            </label>
          </div>
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Date</th><th>Receipt</th><th>Member</th><th>Type</th><th className="num">Paid</th><th className="num">Commission</th></tr></thead>
              <tbody>
                {payments?.map((p) => (
                  <tr key={p.id}>
                    <td>{shortDate(p.paidOn)}</td>
                    <td><Link to={`/fees/receipt/${p.id}`}>{p.receiptNo}</Link></td>
                    <td><Link to={`/members/${p.memberId}`}>{p.memberName}</Link></td>
                    <td>{kindLabel(p.kind)}</td>
                    <td className="num">{money(p.paid)}</td>
                    <td className="num">{money(p.commission)}</td>
                  </tr>
                ))}
              </tbody>
              {payments && payments.length > 0 && (
                <tfoot><tr><td colSpan={4}><strong>Total</strong></td><td className="num"><strong>{money(collected)}</strong></td><td className="num"><strong>{money(total)}</strong></td></tr></tfoot>
              )}
            </table>
            {payments && payments.length === 0 && <p className="empty">No commission payments in this period.</p>}
          </div>
        </>
      )}
    </>
  );
}
