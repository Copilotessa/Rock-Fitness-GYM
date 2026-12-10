import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client.js';
import { useAuth } from '../auth/AuthContext.jsx';
import PageHeader from '../components/PageHeader.jsx';
import StatCard from '../components/StatCard.jsx';
import { money } from '../lib/format.js';

const emptyForm = { id: null, name: '', type: 'bank', provider: '', accountNumber: '', openingBalance: '' };

export default function Accounts() {
  const { user } = useAuth();
  const isOwner = user?.role === 'owner';
  const [rows, setRows] = useState(null);
  const [form, setForm] = useState(null);
  const [error, setError] = useState('');
  const load = () => api('/accounts').then((d) => setRows(d.accounts));
  useEffect(() => { load().catch((e) => setError(e.message)); }, []);

  function startCreate() { setForm({ ...emptyForm }); }
  function startEdit(a) {
    setForm({ id: a.id, name: a.name, type: a.type, provider: a.provider || '', accountNumber: a.accountNumber || '', openingBalance: '' });
  }

  async function save(e) {
    e.preventDefault();
    setError('');
    try {
      if (form.id) {
        await api(`/accounts/${form.id}`, {
          method: 'PATCH',
          body: { name: form.name, provider: form.provider || undefined, accountNumber: form.accountNumber || undefined },
        });
      } else {
        await api('/accounts', {
          method: 'POST',
          body: {
            name: form.name,
            type: form.type,
            provider: form.provider || undefined,
            accountNumber: form.accountNumber || undefined,
            openingBalance: Number(form.openingBalance || 0),
          },
        });
      }
      setForm(null);
      await load();
    } catch (err) { setError(err.message); }
  }

  const cash = rows?.find((a) => a.type === 'cash');
  const bankTotal = rows?.filter((a) => a.type === 'bank').reduce((s, a) => s + a.balance, 0) ?? 0;

  function chipLabel(a) {
    if (a.type === 'cash') return 'Cash';
    if (a.type === 'mobile_wallet') return a.provider || 'Mobile Wallet';
    return a.provider || 'Bank';
  }

  return (
    <>
      <PageHeader title="Accounts" sub="Cash in hand and bank balances">
        {isOwner && <button className="btn" onClick={startCreate}>Add account</button>}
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
            {!form.id && (
              <label className="field"><span>Type</span>
                <select className="input" value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>
                  <option value="bank">Bank</option>
                  <option value="mobile_wallet">Mobile Wallet</option>
                </select>
              </label>
            )}
            {(form.id ? true : form.type === 'mobile_wallet') && (
              <label className="field"><span>Provider</span><input className="input" value={form.provider} onChange={(e) => setForm({ ...form, provider: e.target.value })} placeholder="JazzCash" /></label>
            )}
            <label className="field"><span>Account number</span><input className="input" value={form.accountNumber} onChange={(e) => setForm({ ...form, accountNumber: e.target.value })} placeholder="03001234567" /></label>
            {!form.id && (
              <label className="field"><span>Opening balance</span><input className="input" type="number" min="0" step="0.01" value={form.openingBalance} onChange={(e) => setForm({ ...form, openingBalance: e.target.value })} /></label>
            )}
          </div>
          <div className="form-actions">
            <button className="btn" type="submit">Save</button>
            <button className="btn btn-ghost" type="button" onClick={() => setForm(null)}>Cancel</button>
          </div>
        </form>
      )}
      <div className="tile-grid">
        {rows?.map((a) => (
          <div key={a.id} className={`tile${a.active ? '' : ' is-off'}`}>
            <Link to={`/accounts/${a.id}`} className="tile-link">
              <div className="tile-top">
                <h2 className="tile-name">{a.name}</h2>
                <span className="chip">{chipLabel(a)}</span>
              </div>
              <div className="pkg-price">
                <span className="pkg-amount">{money(a.balance)}</span>
                <span className="pkg-period">Balance</span>
              </div>
            </Link>
            {isOwner && a.type !== 'cash' && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => startEdit(a)}>Edit</button>
            )}
          </div>
        ))}
      </div>
    </>
  );
}
