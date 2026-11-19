import { useEffect, useState } from 'react';
import { api } from '../api/client.js';
import { useAuth } from '../auth/AuthContext.jsx';
import PageHeader from '../components/PageHeader.jsx';
import { money, PERIOD_LABELS } from '../lib/format.js';

const EMPTY = { name: '', gender: 'any', period: 'monthly', price: '', active: true };

export default function Packages() {
  const { user } = useAuth();
  const isOwner = user?.role === 'owner';
  const [rows, setRows] = useState(null);
  const [form, setForm] = useState(null); // null = closed, else { id?, ...fields }
  const [error, setError] = useState('');

  const load = () => api('/packages').then((d) => setRows(d.packages));
  useEffect(() => { load().catch((e) => setError(e.message)); }, []);

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });

  async function save(e) {
    e.preventDefault();
    setError('');
    const body = {
      name: form.name, gender: form.gender, period: form.period,
      price: Number(form.price), active: form.active,
    };
    try {
      await api(form.id ? `/packages/${form.id}` : '/packages', { method: form.id ? 'PATCH' : 'POST', body });
      setForm(null);
      await load();
    } catch (err) {
      setError(err.message);
    }
  }

  async function remove(p) {
    if (!window.confirm(`Delete package "${p.name}"?`)) return;
    setError('');
    try {
      await api(`/packages/${p.id}`, { method: 'DELETE' });
      await load();
    } catch (err) {
      setError(err.status === 409 ? 'This package has members or history. Mark it inactive instead.' : err.message);
    }
  }

  return (
    <>
      <PageHeader title="Packages" sub="Plans members can join">
        {isOwner && <button className="btn" onClick={() => setForm({ ...EMPTY })}>Add package</button>}
      </PageHeader>
      {error && <p className="error">{error}</p>}

      {form && (
        <form className="card" onSubmit={save} style={{ marginBottom: '1.25rem', maxWidth: 640 }}>
          <div className="form-grid">
            <label className="field span-2"><span>Name</span>
              <input className="input" value={form.name} onChange={set('name')} required />
            </label>
            <label className="field"><span>For</span>
              <select className="input" value={form.gender} onChange={set('gender')}>
                <option value="any">Everyone</option><option value="male">Men</option><option value="female">Women</option>
              </select>
            </label>
            <label className="field"><span>Period</span>
              <select className="input" value={form.period} onChange={set('period')}>
                {Object.entries(PERIOD_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </label>
            <label className="field"><span>Price</span>
              <input className="input" type="number" min="1" value={form.price} onChange={set('price')} required />
            </label>
            <label className="check"><input type="checkbox" checked={form.active} onChange={set('active')} /> Active</label>
          </div>
          <div className="form-actions">
            <button className="btn" type="submit">Save</button>
            <button className="btn btn-ghost" type="button" onClick={() => setForm(null)}>Cancel</button>
          </div>
        </form>
      )}

      <div className="tile-grid">
        {rows?.map((p) => (
          <article key={p.id} className={`tile pkg${p.active ? '' : ' is-off'}`}>
            <div className="tile-top">
              <h2 className="tile-name">{p.name}</h2>
              <span className="chip">{p.gender === 'any' ? 'Everyone' : p.gender === 'male' ? 'Men' : 'Women'}</span>
            </div>
            <div className="pkg-price">
              <span className="pkg-amount">{money(p.price)}</span>
              <span className="pkg-period">{PERIOD_LABELS[p.period]}</span>
            </div>
            <div className="tile-foot">
              <span className="tile-count"><strong>{p.memberCount}</strong> members</span>
              <span className={`dot ${p.active ? 'dot-on' : 'dot-off'}`}>{p.active ? 'Active' : 'Inactive'}</span>
            </div>
            {isOwner && (
              <div className="tile-actions">
                <button className="btn btn-ghost btn-sm" onClick={() => setForm({ ...p })}>Edit</button>
                <button className="btn btn-danger btn-sm" onClick={() => remove(p)}>Delete</button>
              </div>
            )}
          </article>
        ))}
      </div>
      {rows && rows.length === 0 && <p className="empty">No packages yet. Add the plans members can join.</p>}
    </>
  );
}
