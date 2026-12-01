import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client.js';
import PageHeader from '../components/PageHeader.jsx';
import StatCard from '../components/StatCard.jsx';
import { money, shortDate } from '../lib/format.js';

export default function Dashboard() {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    api('/dashboard').then((d) => setData(d)).catch((e) => setError(e.message));
  }, []);

  const today = new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
  const owner = Boolean(data?.money);

  return (
    <>
      <PageHeader title="Dashboard" sub={today} />
      {error && <p className="error">{error}</p>}
      {!data && !error && <p className="page-sub">Loading…</p>}
      {data && (
        <>
          {owner && (
            <div className="stat-strip stat-board">
              <StatCard lead label="Cash in hand" value={money(data.money.cashInHand)} />
              <StatCard label="In banks" value={money(data.money.inBanks)} />
              <StatCard label="Spent today" value={money(data.money.expensesToday)} />
              <StatCard label="Net this month" value={money(data.money.monthNet)} />
            </div>
          )}
          <div className="stat-strip stat-board">
            <StatCard lead={!owner} label="Collected today" value={money(data.today.collected)} />
            <StatCard label="New members" value={data.today.newMembers} />
            <StatCard label="Due now" value={data.members.dueCount} />
            <StatCard label="Expiring soon" value={data.members.expiringSoon} />
          </div>
          {data.todaysCheckins !== undefined && (
            <div className="stat-strip stat-board">
              <StatCard label="Check-ins Today" value={data.todaysCheckins} />
              <StatCard label="Unmatched Check-ins Today" value={data.unmatchedCheckinsToday} />
            </div>
          )}

          <div className="quick-links">
            <Link className="btn" to="/members/new">Add member</Link>
            <Link className="btn btn-ghost" to="/fees">Collect fees</Link>
            <Link className="btn btn-ghost" to="/expenses">Add expense</Link>
          </div>

          <h2 className="form-section">Recent payments</h2>
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Receipt</th><th>Date</th><th>Member</th><th className="num">Paid</th></tr></thead>
              <tbody>
                {data.recentPayments.map((p) => (
                  <tr key={p.id}>
                    <td><Link to={`/fees/receipt/${p.id}`}>{p.receiptNo}</Link></td>
                    <td>{shortDate(p.paidOn)}</td>
                    <td>{p.memberName}</td>
                    <td className="num">{money(p.paid)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {data.recentPayments.length === 0 && <p className="empty">No payments yet.</p>}
          </div>
        </>
      )}
    </>
  );
}
