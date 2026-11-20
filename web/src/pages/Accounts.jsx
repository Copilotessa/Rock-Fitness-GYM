import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client.js';
import { useAuth } from '../auth/AuthContext.jsx';
import PageHeader from '../components/PageHeader.jsx';
import StatCard from '../components/StatCard.jsx';
import { money } from '../lib/format.js';

export default function Accounts() {
  const { user } = useAuth();
  const isOwner = user?.role === 'owner';
  const [rows, setRows] = useState(null);
  const [form, setForm] = useState(null);
  const [error, setError] = useState('');
  const load = () => api('/accounts').then((d) => setRows(d.accounts));
  useEffect(() => { load().catch((e) => setError(e.message)); }, []);

  async function save(e) {
    e.preventDefault();
    setError('');
    try {
      await api('/accounts', { method: 'POST', body: { name: form.name, openingBalance: Number(form.openingBalance || 0) } });
      setForm(null);
      await load();
    } catch (err) { setError(err.message); }
  }

  const cash = rows?.find((a) => a.type === 'cash');
  const bankTotal = rows?.filter((a) => a.type === 'bank').reduce((s, a) => s + a.balance, 0) ?? 0;

  return (
    <>
      <PageHeader title="Accounts" sub="Cash in hand and bank balances">
        {isOwner && <button className="btn" onClick={() => setForm({ name: '', openingBalance: '' })}>Add bank account</button>}
      </PageHeader>
      {error && <p className="error">{error}</p>}
      {rows && (
        <div className="stat-strip stat-board">
          <StatCard label="Cash in hand" value={money(cash?.balance)} lead />
          <StatCard label="In banks" value={money(bankTotal)} />
        </div>
      )}
      {form && (
        <form className="card form-card" onSubmit={save} style={{ marginBottom: '1.25rem', maxWidth: 520 }}>
          <div className="form-grid">
            <label className="field"><span>Account name</span><input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required /></label>
            <label className="field"><span>Opening balance</span><input className="input" type="number" min="0" step="0.01" value={form.openingBalance} onChange={(e) => setForm({ ...form, openingBalance: e.target.value })} /></label>
          </div>
          <div className="form-actions">
            <button className="btn" type="submit">Save</button>
            <button className="btn btn-ghost" type="button" onClick={() => setForm(null)}>Cancel</button>
          </div>
        </form>
      )}
      <div className="tile-grid">
        {rows?.map((a) => (
          <Link key={a.id} to={`/accounts/${a.id}`} className={`tile${a.active ? '' : ' is-off'}`}>
            <div className="tile-top">
              <h2 className="tile-name">{a.name}</h2>
              <span className="chip">{a.type === 'cash' ? 'Cash' : 'Bank'}</span>
            </div>
            <div className="pkg-price">
              <span className="pkg-amount">{money(a.balance)}</span>
              <span className="pkg-period">Balance</span>
            </div>
          </Link>
        ))}
      </div>
    </>
  );
}
