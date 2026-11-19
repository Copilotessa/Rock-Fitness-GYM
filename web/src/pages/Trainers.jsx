import { useEffect, useState } from 'react';
import { api } from '../api/client.js';
import { useAuth } from '../auth/AuthContext.jsx';
import PageHeader from '../components/PageHeader.jsx';

const EMPTY = { name: '', phone: '', isPersonalTrainer: false, isGymTrainer: true, status: 'active' };

const typeLabel = (t) =>
  [t.isPersonalTrainer && 'Personal', t.isGymTrainer && 'Gym'].filter(Boolean).join(' + ') || '—';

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

      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr><th>Name</th><th>Phone</th><th>Type</th><th className="num">Members</th><th>Status</th>{isOwner && <th />}</tr>
          </thead>
          <tbody>
            {rows?.map((t) => (
              <tr key={t.id}>
                <td>{t.name}</td>
                <td>{t.phone || '—'}</td>
                <td>{typeLabel(t)}</td>
                <td className="num">{t.memberCount}</td>
                <td>{t.status === 'active' ? 'Active' : 'Inactive'}</td>
                {isOwner && (
                  <td className="num">
                    <button className="btn btn-ghost btn-sm" onClick={() => setForm({ ...t })}>Edit</button>{' '}
                    <button className="btn btn-danger btn-sm" onClick={() => remove(t)}>Delete</button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
        {rows && rows.length === 0 && <p className="empty">No trainers yet.</p>}
      </div>
    </>
  );
}
