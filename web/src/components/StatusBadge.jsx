const LABELS = {
  trial: 'Trial', active: 'Active', grace: 'Grace', expired: 'Expired',
  frozen: 'Frozen', inactive: 'Inactive', blocked: 'Blocked',
};

export default function StatusBadge({ status }) {
  return <span className={`badge badge-${status}`}>{LABELS[status] ?? status}</span>;
}
