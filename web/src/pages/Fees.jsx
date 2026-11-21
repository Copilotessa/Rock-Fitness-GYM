import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api/client.js';
import { useAuth } from '../auth/AuthContext.jsx';
import PageHeader from '../components/PageHeader.jsx';
import StatCard from '../components/StatCard.jsx';
import FeeDialog from '../components/FeeDialog.jsx';
import CouponsTab from './CouponsTab.jsx';
import { money, shortDate } from '../lib/format.js';

export default function Fees() {
  const { user } = useAuth();
  const isOwner = user?.role === 'owner';
  const navigate = useNavigate();
  const [tab, setTab] = useState('Due');
  const [stats, setStats] = useState(null);
  const [due, setDue] = useState(null);
  const [expiring, setExpiring] = useState(null);
  const [payments, setPayments] = useState(null);
  const [ticking, setTicking] = useState(null); // { id, name }
  const [error, setError] = useState('');

  const load = useCallback(() => {
    setError('');
    if (isOwner) api('/fees/stats').then((d) => setStats(d.stats)).catch((e) => setError(e.message));
    api('/fees/due').then((d) => setDue(d.due)).catch((e) => setError(e.message));
    api('/fees/expiring').then((d) => setExpiring(d.expiring)).catch(() => setExpiring([]));
    api('/fees/payments?limit=100').then((d) => setPayments(d.payments)).catch(() => setPayments([]));
  }, [isOwner]);
  useEffect(load, [load]);

  const tabs = isOwner ? ['Due', 'Expiring soon', 'Payments', 'Coupons'] : ['Due', 'Expiring soon', 'Payments'];

  const memberRow = (d, withTick) => (
    <tr key={d.member.id}>
      <td>
        <div className="who-text">
          <Link to={`/members/${d.member.id}`}>{d.member.name}</Link>
          <span className="who-sub"><span className="code">{d.member.memberCode}</span><span>{d.member.phone}</span></span>
        </div>
      </td>
      <td>{d.member.membership?.packageName ?? '—'}</td>
      <td>
        <div className="stack">
          <span>{d.firstPayment ? 'New member' : shortDate(d.member.membership?.expiryDate)}</span>
          {!d.firstPayment && <span className={`sub ${d.daysOver > 0 ? 'left-over' : 'left-soon'}`}>
            {d.daysOver > 0 ? `${d.daysOver} days over` : d.daysOver === 0 ? 'Due today' : `${-d.daysOver} days left`}
          </span>}
        </div>
      </td>
      <td className="num">
        <div className="stack">
          <span>{money(d.amountDue)}</span>
          {d.outstanding > 0 && <span className="sub left-over">+ {money(d.outstanding)} owed</span>}
        </div>
      </td>
      <td className="num">
        {withTick && (
          <button className="btn btn-sm" onClick={() => setTicking({ id: d.member.id, name: d.member.name })}>Tick paid</button>
        )}
      </td>
    </tr>
  );

  const memberTable = (rows, withTick, empty) => (
    <div className="table-wrap">
      <table className="table">
        <thead><tr><th>Member</th><th>Package</th><th>Cycle date</th><th className="num">Fee</th><th /></tr></thead>
        <tbody>{rows?.map((d) => memberRow(d, withTick))}</tbody>
      </table>
      {rows && rows.length === 0 && <p className="empty">{empty}</p>}
    </div>
  );

  return (
    <>
      <PageHeader title="Fees" sub="Tick a member when their fee is paid" />
      {error && <p className="error">{error}</p>}
      {stats && (
        <div className="stat-strip stat-board">
          <StatCard label="Collected today" value={money(stats.collectedToday)} lead />
          <StatCard label="Collected this month" value={money(stats.collectedMonth)} />
          <StatCard label="Due now" value={money(stats.totalDue)} />
          <StatCard label="Members due" value={stats.dueCount} />
          <StatCard label="Expiring soon" value={stats.expiringSoon} />
        </div>
      )}

      <div className="tabs" role="tablist">
        {tabs.map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} className={`tab${tab === t ? ' active' : ''}`} onClick={() => setTab(t)}>{t}</button>
        ))}
      </div>

      {tab === 'Due' && memberTable(due, true, 'Nobody is due. Everyone is paid up.')}
      {tab === 'Expiring soon' && memberTable(expiring, true, 'No fees fall due in the next 7 days.')}
      {tab === 'Payments' && (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Receipt</th><th>Date</th><th>Member</th><th>Account</th><th className="num">Paid</th><th>Status</th></tr></thead>
            <tbody>
              {payments?.map((p) => (
                <tr key={p.id}>
                  <td><Link to={`/fees/receipt/${p.id}`}>{p.receiptNo}</Link></td>
                  <td>{shortDate(p.paidOn)}</td>
                  <td><Link to={`/members/${p.memberId}`}>{p.memberName}</Link></td>
                  <td>{p.accountName}</td>
                  <td className="num">{money(p.paid)}</td>
                  <td>{p.reversed ? <span className="chip">Reversed</span> : p.balance > 0 ? `Owes ${money(p.balance)}` : 'Paid'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {payments && payments.length === 0 && <p className="empty">No payments yet. Tick a member from the Due tab.</p>}
        </div>
      )}
      {tab === 'Coupons' && isOwner && <CouponsTab />}

      {ticking && (
        <FeeDialog
          memberId={ticking.id}
          memberName={ticking.name}
          onClose={() => setTicking(null)}
          onDone={(p) => { setTicking(null); load(); navigate(`/fees/receipt/${p.id}`); }}
        />
      )}
    </>
  );
}
