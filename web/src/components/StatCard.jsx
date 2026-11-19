export default function StatCard({ label, value, lead = false }) {
  return (
    <div className={lead ? 'stat stat-lead' : 'stat'}>
      <div className="stat-label">{label}</div>
      <div className="stat-value">{value}</div>
    </div>
  );
}
