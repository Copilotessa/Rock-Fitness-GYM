import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client.js';
import { useAuth } from '../auth/AuthContext.jsx';
import PageHeader from '../components/PageHeader.jsx';
import { money } from '../lib/format.js';

const EMPTY = { name: '', phone: '', isPersonalTrainer: false, isGymTrainer: true, status: 'active' };

const initials = (name) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');

export default function Trainers() {
  const { user } = useAuth();
  const isOwner = user?.role === 'owner';
  const [rows, setRows] = useState(null);
  const [form, setForm] = useState(null);
  const [error, setError] = useState('');

  const load = () => api('/trainers').then((d) => setRows(d.trainers));
  useEffect(() => { load().catch((e) => setError(e.message)); }, []);

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });

  async function save(e) {
    e.preventDefault();
    setError('');
    const body = {
      name: form.name,
      phone: form.phone ? form.phone : null,
      isPersonalTrainer: form.isPersonalTrainer,
      isGymTrainer: form.isGymTrainer,
      status: form.status,
    };
    try {
      await api(form.id ? `/trainers/${form.id}` : '/trainers', { method: form.id ? 'PATCH' : 'POST', body });
      setForm(null);
      await load();
    } catch (err) {
      setError(err.message);
    }
  }

  async function remove(t) {
    if (!window.confirm(`Delete trainer "${t.name}"?`)) return;
    setError('');
    try {
      await api(`/trainers/${t.id}`, { method: 'DELETE' });
      await load();
    } catch (err) {
      setError(err.status === 409 ? 'This trainer has members or history. Mark them inactive instead.' : err.message);
    }
  }

  return (
    <>
      <PageHeader title="Trainers" sub="Gym and personal trainers">
        {isOwner && <button className="btn" onClick={() => setForm({ ...EMPTY })}>Add trainer</button>}
      </PageHeader>
      {error && <p className="error">{error}</p>}

      {form && (
        <form className="card" onSubmit={save} style={{ marginBottom: '1.25rem', maxWidth: 640 }}>
          <div className="form-grid">
            <label className="field"><span>Name</span>
              <input className="input" value={form.name} onChange={set('name')} required />
            </label>
            <label className="field"><span>Phone</span>
              <input className="input" value={form.phone ?? ''} onChange={set('phone')} />
            </label>
            <label className="check"><input type="checkbox" checked={form.isGymTrainer} onChange={set('isGymTrainer')} /> Gym trainer</label>
            <label className="check"><input type="checkbox" checked={form.isPersonalTrainer} onChange={set('isPersonalTrainer')} /> Personal trainer</label>
            <label className="field"><span>Status</span>
              <select className="input" value={form.status} onChange={set('status')}>
                <option value="active">Active</option><option value="inactive">Inactive</option>
              </select>
            </label>
          </div>
          <div className="form-actions">
            <button className="btn" type="submit">Save</button>
            <button className="btn btn-ghost" type="button" onClick={() => setForm(null)}>Cancel</button>
          </div>
        </form>
      )}

      <div className="tile-grid">
        {rows?.map((t) => (
          <article key={t.id} className={`tile trn${t.status === 'active' ? '' : ' is-off'}`}>
            <div className="tile-top">
              <span className="monogram" aria-hidden="true">{initials(t.name)}</span>
              <div>
                <h2 className="tile-name"><Link className="tile-link" to={`/trainers/${t.id}`}>{t.name}</Link></h2>
                <p className="tile-sub">{t.phone || 'No phone'}</p>
              </div>
            </div>
            <div className="chips">
              {t.isGymTrainer && <span className="chip">Gym</span>}
              {t.isPersonalTrainer && <span className="chip chip-accent">Personal</span>}
            </div>
            <div className="tile-foot">
              <span className="tile-count"><strong>{t.memberCount}</strong> members</span>
              {isOwner && <span className="tile-commission">Commission this month <strong>{money(t.commissionMonth)}</strong></span>}
              <span className={`dot ${t.status === 'active' ? 'dot-on' : 'dot-off'}`}>{t.status === 'active' ? 'Active' : 'Inactive'}</span>
            </div>
            {isOwner && (
              <div className="tile-actions">
                <button className="btn btn-ghost btn-sm" onClick={() => setForm({ ...t })}>Edit</button>
                <button className="btn btn-danger btn-sm" onClick={() => remove(t)}>Delete</button>
              </div>
            )}
          </article>
        ))}
      </div>
      {rows && rows.length === 0 && <p className="empty">No trainers yet. Add the people who coach here.</p>}
    </>
  );
}
