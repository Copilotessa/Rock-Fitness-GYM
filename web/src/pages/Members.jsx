import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client.js';
import PageHeader from '../components/PageHeader.jsx';
import StatusBadge from '../components/StatusBadge.jsx';
import { shortDate } from '../lib/format.js';

const STATUS_OPTIONS = ['trial', 'active', 'grace', 'expired', 'frozen', 'inactive', 'blocked'];
const STAT_LABELS = [
  ['total', 'Total'], ['active', 'Active'], ['grace', 'Grace'], ['expired', 'Expired'],
  ['frozen', 'Frozen'], ['newThisMonth', 'New this month'],
];

function daysLabel(m) {
  const d = m.membership?.daysLeft;
  if (d === null || d === undefined) return '—';
  if (d < 0) return `${-d} days over`;
  return `${d} days`;
}

const initials = (name) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');
function leftTone(m) {
  const d = m.membership?.daysLeft;
  if (d === null || d === undefined) return 'none';
  return d < 0 ? 'over' : d <= 7 ? 'soon' : 'ok';
}

export default function Members() {
  const [q, setQ] = useState('');
  const [filters, setFilters] = useState({ status: '', gender: '', packageId: '', trainerId: '' });
  const [rows, setRows] = useState(null);
  const [stats, setStats] = useState(null);
  const [packages, setPackages] = useState([]);
  const [trainers, setTrainers] = useState([]);
  const [error, setError] = useState('');

  useEffect(() => {
    api('/members/stats').then((d) => setStats(d.stats)).catch(() => {});
    api('/packages').then((d) => setPackages(d.packages)).catch(() => {});
    api('/trainers').then((d) => setTrainers(d.trainers)).catch(() => {});
  }, []);

  useEffect(() => {
    const params = new URLSearchParams();
    if (q.trim()) params.set('q', q.trim());
    for (const [k, v] of Object.entries(filters)) if (v) params.set(k, v);
    let cancelled = false;
    const timer = setTimeout(() => {
      api(`/members?${params}`)
        .then((d) => { if (!cancelled) { setRows(d.members); setError(''); } })
        .catch((e) => { if (!cancelled) setError(e.message); });
    }, 250);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [q, filters]);

  const setFilter = (k) => (e) => setFilters({ ...filters, [k]: e.target.value });

  return (
    <>
      <PageHeader title="Members" sub="Everyone who trains here">
        <Link className="btn" to="/members/new">Add member</Link>
      </PageHeader>

      {stats && (
        <div className="stat-strip">
          {STAT_LABELS.map(([k, label]) => (
            <div className={`stat s-${k}`} key={k}>
              <div className="stat-label">{label}</div>
              <div className="stat-value">{stats[k]}</div>
            </div>
          ))}
        </div>
      )}

      <div className="toolbar">
        <input className="input grow" placeholder="Search name, phone or code" value={q} onChange={(e) => setQ(e.target.value)} />
        <select className="input" aria-label="Status" value={filters.status} onChange={setFilter('status')}>
          <option value="">All statuses</option>
          {STATUS_OPTIONS.map((s) => <option key={s} value={s}>{s[0].toUpperCase() + s.slice(1)}</option>)}
        </select>
        <select className="input" aria-label="Gender" value={filters.gender} onChange={setFilter('gender')}>
          <option value="">Any gender</option><option value="male">Male</option><option value="female">Female</option>
        </select>
        <select className="input" aria-label="Package" value={filters.packageId} onChange={setFilter('packageId')}>
          <option value="">All packages</option>
          {packages.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <select className="input" aria-label="Trainer" value={filters.trainerId} onChange={setFilter('trainerId')}>
          <option value="">All trainers</option>
          {trainers.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
      </div>
      {error && <p className="error">{error}</p>}

      <div className="table-wrap">
        <table className="table members-table">
          <thead>
            <tr><th>Member</th><th>Package</th><th>Expires</th><th>Status</th></tr>
          </thead>
          <tbody>
            {rows?.map((m) => (
              <tr key={m.id}>
                <td>
                  <div className="who">
                    <span className="avatar" aria-hidden="true">{initials(m.name)}</span>
                    <div className="who-text">
                      <Link to={`/members/${m.id}`}>{m.name}</Link>
                      <span className="who-sub"><span className="code">{m.memberCode}</span><span>{m.phone}</span></span>
                    </div>
                  </div>
                </td>
                <td>
                  <div className="stack">
                    <span>{m.membership?.packageName ?? '—'}</span>
                    <span className="sub">{m.membership?.trainerName ?? 'No trainer'}</span>
                  </div>
                </td>
                <td>
                  <div className="stack">
                    <span>{shortDate(m.membership?.expiryDate)}</span>
                    <span className={`sub left-${leftTone(m)}`}>{daysLabel(m)}</span>
                  </div>
                </td>
                <td><StatusBadge status={m.status} /></td>
              </tr>
            ))}
          </tbody>
        </table>
        {rows && rows.length === 0 && <p className="empty">No members match.</p>}
      </div>
    </>
  );
}
