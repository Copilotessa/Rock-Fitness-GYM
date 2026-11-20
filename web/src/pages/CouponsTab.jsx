import { useEffect, useState } from 'react';
import { api } from '../api/client.js';
import { shortDate } from '../lib/format.js';

const EMPTY = { code: '', type: 'percent', value: '', expiresOn: '', usageLimit: '' };

export default function CouponsTab() {
  const [rows, setRows] = useState(null);
  const [form, setForm] = useState(EMPTY);
  const [error, setError] = useState('');
  const load = () => api('/coupons').then((d) => setRows(d.coupons));
  useEffect(() => { load().catch((e) => setError(e.message)); }, []);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  async function add(e) {
    e.preventDefault();
    setError('');
    const body = { code: form.code, type: form.type, value: Number(form.value) };
    if (form.expiresOn) body.expiresOn = form.expiresOn;
    if (form.usageLimit) body.usageLimit = Number(form.usageLimit);
    try {
      await api('/coupons', { method: 'POST', body });
      setForm(EMPTY);
      await load();
    } catch (err) { setError(err.message); }
  }

  async function toggle(c) {
    setError('');
    try { await api(`/coupons/${c.id}`, { method: 'PATCH', body: { active: !c.active } }); await load(); }
    catch (err) { setError(err.message); }
  }

  return (
    <>
      {error && <p className="error">{error}</p>}
      <form className="card form-card" onSubmit={add} style={{ marginBottom: '1.25rem' }}>
        <div className="form-grid">
          <label className="field"><span>Code</span><input className="input" value={form.code} onChange={set('code')} required /></label>
          <label className="field"><span>Type</span>
            <select className="input" value={form.type} onChange={set('type')}><option value="percent">Percent off</option><option value="flat">Rs off</option></select>
          </label>
          <label className="field"><span>Value</span><input className="input" type="number" min="1" step="0.01" value={form.value} onChange={set('value')} required /></label>
          <label className="field"><span>Expires</span><input className="input" type="date" value={form.expiresOn} onChange={set('expiresOn')} /></label>
          <label className="field"><span>Uses allowed</span><input className="input" type="number" min="1" value={form.usageLimit} onChange={set('usageLimit')} /></label>
        </div>
        <div className="form-actions"><button className="btn" type="submit">Add coupon</button></div>
      </form>
      <div className="table-wrap">
        <table className="table">
          <thead><tr><th>Code</th><th>Discount</th><th>Expires</th><th>Used</th><th /></tr></thead>
          <tbody>
            {rows?.map((c) => (
              <tr key={c.id}>
                <td>{c.code}</td>
                <td>{c.type === 'percent' ? `${c.value}%` : `Rs ${c.value}`}</td>
                <td>{c.expiresOn ? shortDate(c.expiresOn) : 'No expiry'}</td>
                <td>{c.usedCount}{c.usageLimit ? ` of ${c.usageLimit}` : ''}</td>
                <td className="num"><button className="btn btn-ghost btn-sm" onClick={() => toggle(c)}>{c.active ? 'Turn off' : 'Turn on'}</button></td>
              </tr>
            ))}
          </tbody>
        </table>
        {rows && rows.length === 0 && <p className="empty">No coupons yet. Add one above.</p>}
      </div>
    </>
  );
}
