import StatCard from '../components/StatCard.jsx';

export default function Dashboard() {
  const today = new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
  return (
    <>
      <div className="page-head">
        <h1 className="page-title">Dashboard</h1>
        <p className="page-sub">{today}</p>
      </div>
      <div className="stat-grid">
        <StatCard lead label="Cash in hand" value="—" />
        <StatCard label="Cash received today" value="—" />
        <StatCard label="Expenses today" value="—" />
        <StatCard label="Members expiring soon" value="—" />
      </div>
      <div className="card">Live figures arrive with the fees and accounts plans.</div>
    </>
  );
}
