import { useEffect, useState } from 'react';
import { api } from '../api/client.js';
import { useAuth } from '../auth/AuthContext.jsx';
import PageHeader from '../components/PageHeader.jsx';
import StatCard from '../components/StatCard.jsx';
import { money, shortDate } from '../lib/format.js';

const today = () => {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

export default function Expenses() {
  const { user } = useAuth();
  const isOwner = user?.role === 'owner';
  const [rows, setRows] = useState(null);
  const [total, setTotal] = useState(0);
  const [stats, setStats] = useState(null);
  const [heads, setHeads] = useState([]);
  const [accounts, setAccounts] = useState([]);
  const [filter, setFilter] = useState({ headId: '', from: '', to: '' });
  const [form, setForm] = useState(null); // null | { id?, headId, accountId, date, description, amount }
  const [newHead, setNewHead] = useState('');
  const [error, setError] = useState('');

  const load = () => {
    const qs = new URLSearchParams();
    Object.entries(filter).forEach(([k, v]) => { if (v) qs.set(k, v); });
    api(`/expenses?${qs}`).then((d) => { setRows(d.expenses); setTotal(d.total); }).catch((e) => setError(e.message));
    if (isOwner) api('/expenses/stats').then((d) => setStats(d.stats)).catch(() => {});
  };
  useEffect(load, [filter]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    api('/expenses/heads').then((d) => setHeads(d.heads)).catch(() => {});
    api('/accounts').then((d) => setAccounts(d.accounts.filter((a) => a.active))).catch(() => {});
  }, []);

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const openNew = () => setForm({ headId: heads[0]?.id ?? '', accountId: '', date: today(), description: '', amount: '' });
  const openEdit = (x) => setForm({ id: x.id, headId: x.headId, accountId: x.accountId, date: x.date, description: x.description, amount: String(x.amount) });

  async function save(e) {
    e.preventDefault();
    setError('');
    const body = {
      headId: Number(form.headId),
      ...(form.accountId ? { accountId: Number(form.accountId) } : {}),
      date: form.date,
      description: form.description,
      amount: Number(form.amount),
    };
    try {
      await api(form.id ? `/expenses/${form.id}` : '/expenses', { method: form.id ? 'PATCH' : 'POST', body });
      setForm(null);
      load();
    } catch (err) { setError(err.message); }
  }

  async function addHead(e) {
    e.preventDefault();
    setError('');
    try {
      await api('/expenses/heads', { method: 'POST', body: { name: newHead } });
      setNewHead('');
      setHeads((await api('/expenses/heads')).heads);
    } catch (err) { setError(err.message); }
  }

  return (
    <>
      <PageHeader title="Expenses" sub="Money the gym spends">
        <button className="btn" onClick={openNew}>Add expense</button>
      </PageHeader>
      {error && <p className="error">{error}</p>}
      {isOwner && stats && (
        <div className="stat-strip stat-board">
          <StatCard label="Spent today" value={money(stats.today)} lead />
          <StatCard label="Spent this month" value={money(stats.month)} />
          <StatCard label="Biggest head this month" value={stats.topHead ?? '—'} />
        </div>
      )}

      {form && (
        <form className="card form-card" onSubmit={save} style={{ marginBottom: '1.25rem', maxWidth: 640 }}>
          <div className="form-grid">
            <label className="field"><span>Head</span>
              <select className="input" value={form.headId} onChange={set('headId')} required>
                {heads.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}
              </select>
            </label>
            <label className="field"><span>Amount</span>
              <input className="input" type="number" min="0.01" step="0.01" value={form.amount} onChange={set('amount')} required />
            </label>
            <label className="field"><span>Date</span>
              <input className="input" type="date" value={form.date} onChange={set('date')} required />
            </label>
            <label className="field"><span>Paid from</span>
              <select className="input" value={form.accountId} onChange={set('accountId')}>
                <option value="">Cash book</option>
                {accounts.filter((a) => a.type === 'bank').map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            </label>
            <label className="field full"><span>Description</span>
              <input className="input" value={form.description} onChange={set('description')} required />
            </label>
          </div>
          <div className="form-actions">
            <button className="btn" type="submit">{form.id ? 'Save changes' : 'Save expense'}</button>
            <button className="btn btn-ghost" type="button" onClick={() => setForm(null)}>Cancel</button>
          </div>
        </form>
      )}

      <div className="form-grid" style={{ marginBottom: '1rem' }}>
        <label className="field"><span>Head</span>
          <select className="input" value={filter.headId} onChange={(e) => setFilter({ ...filter, headId: e.target.value })}>
            <option value="">All heads</option>
            {heads.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}
          </select>
        </label>
        <label className="field"><span>From</span><input className="input" type="date" value={filter.from} onChange={(e) => setFilter({ ...filter, from: e.target.value })} /></label>
        <label className="field"><span>To</span><input className="input" type="date" value={filter.to} onChange={(e) => setFilter({ ...filter, to: e.target.value })} /></label>
      </div>

      <div className="table-wrap">
        <table className="table">
          <thead><tr><th>Date</th><th>Head</th><th>Description</th><th>Account</th><th className="num">Amount</th><th /></tr></thead>
          <tbody>
            {rows?.map((x) => (
              <tr key={x.id}>
                <td>{shortDate(x.date)}</td>
                <td>{x.headName}</td>
                <td>{x.description}</td>
                <td>{x.accountName}</td>
                <td className="num">{money(x.amount)}</td>
                <td className="num">{isOwner && <button className="btn btn-ghost btn-sm" onClick={() => openEdit(x)}>Edit</button>}</td>
              </tr>
            ))}
          </tbody>
          {rows && rows.length > 0 && (
            <tfoot><tr><td colSpan={4}><strong>Total shown</strong></td><td className="num"><strong>{money(total)}</strong></td><td /></tr></tfoot>
          )}
        </table>
        {rows && rows.length === 0 && <p className="empty">No expenses yet. Add the first one.</p>}
      </div>

      {isOwner && (
        <form onSubmit={addHead} style={{ marginTop: '1.5rem', display: 'flex', gap: '0.5rem', maxWidth: 420 }}>
          <input className="input" placeholder="New expense head" value={newHead} onChange={(e) => setNewHead(e.target.value)} aria-label="New expense head" />
          <button className="btn btn-ghost" type="submit" disabled={!newHead.trim()}>Add head</button>
        </form>
      )}
    </>
  );
}
