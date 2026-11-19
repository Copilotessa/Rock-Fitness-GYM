import StatCard from '../components/StatCard.jsx';

export default function Dashboard() {
  return (
    <>
      <h1 className="page-title">Dashboard</h1>
      <div className="stat-grid">
        <StatCard label="Cash received today" value="—" />
        <StatCard label="Expenses today" value="—" />
        <StatCard label="Cash in hand" value="—" />
        <StatCard label="Members expiring soon" value="—" />
      </div>
      <div className="card">Live figures arrive with the fees and accounts plans.</div>
    </>
  );
}
