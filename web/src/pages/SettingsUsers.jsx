import { useEffect, useState } from 'react';
import { api } from '../api/client.js';
import { useAuth } from '../auth/AuthContext.jsx';
import { shortDate } from '../lib/format.js';

const EMPTY_NEW = { username: '', displayName: '', password: '', role: 'staff' };

export default function SettingsUsers() {
  const { user: me } = useAuth();
  const [users, setUsers] = useState(null);
  const [error, setError] = useState('');
  const [adding, setAdding] = useState(null); // null | new-user draft
  const [editing, setEditing] = useState(null); // null | { id, displayName, role }
  const [resetting, setResetting] = useState(null); // null | { user, password }
  const [notice, setNotice] = useState('');

  const load = () => api('/users').then((d) => setUsers(d.users)).catch((e) => setError(e.message));
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Runs an API call, then reloads. Any error (SELF_CHANGE, LAST_OWNER, ...) is shown inline.
  async function run(fn, done) {
    setError('');
    setNotice('');
    try {
      await fn();
      done?.();
      await load();
    } catch (err) { setError(err.message); }
  }

  const create = (e) => {
    e.preventDefault();
    return run(() => api('/users', { method: 'POST', body: adding }), () => setAdding(null));
  };

  const saveEdit = (e) => {
    e.preventDefault();
    const body = { displayName: editing.displayName, ...(editing.role ? { role: editing.role } : {}) };
    return run(() => api(`/users/${editing.id}`, { method: 'PATCH', body }), () => setEditing(null));
  };

  const setStatus = (u, status) => {
    if (status === 'disabled' && !window.confirm(`Disable ${u.displayName}? They will be logged out at once.`)) return;
    return run(() => api(`/users/${u.id}`, { method: 'PATCH', body: { status } }));
  };

  const resetPassword = (e) => {
    e.preventDefault();
    const { user: u, password } = resetting;
    return run(
      () => api(`/users/${u.id}/reset-password`, { method: 'POST', body: { password } }),
      () => { setResetting(null); setNotice(`Password reset for ${u.displayName}`); },
    );
  };

  const openEdit = (u) => setEditing({ id: u.id, displayName: u.displayName, role: u.id === me?.id ? '' : u.role });

  return (
    <>
      <div className="toolbar">
        <button className="btn" onClick={() => setAdding({ ...EMPTY_NEW })}>Add user</button>
      </div>
      {error && <p className="error">{error}</p>}
      {notice && <p className="saved-note" role="status">{notice}</p>}

      {adding && (
        <form className="card form-card settings-form" onSubmit={create} style={{ marginBottom: '1.25rem' }}>
          <div className="form-grid">
            <label className="field"><span>Username</span>
              <input className="input" value={adding.username} onChange={(e) => setAdding({ ...adding, username: e.target.value })} minLength={3} maxLength={50} autoComplete="off" required />
            </label>
            <label className="field"><span>Display name</span>
              <input className="input" value={adding.displayName} onChange={(e) => setAdding({ ...adding, displayName: e.target.value })} maxLength={100} required />
            </label>
            <label className="field"><span>Password</span>
              <input className="input" type="password" value={adding.password} onChange={(e) => setAdding({ ...adding, password: e.target.value })} minLength={8} autoComplete="new-password" required />
              <small className="field-hint">At least 8 characters.</small>
            </label>
            <label className="field"><span>Role</span>
              <select className="input" value={adding.role} onChange={(e) => setAdding({ ...adding, role: e.target.value })}>
                <option value="staff">Staff</option>
                <option value="owner">Owner</option>
              </select>
            </label>
          </div>
          <div className="form-actions">
            <button className="btn" type="submit">Create user</button>
            <button className="btn btn-ghost" type="button" onClick={() => setAdding(null)}>Cancel</button>
          </div>
        </form>
      )}

      {editing && (
        <form className="card form-card settings-form" onSubmit={saveEdit} style={{ marginBottom: '1.25rem' }}>
          <div className="form-grid">
            <label className="field"><span>Display name</span>
              <input className="input" value={editing.displayName} onChange={(e) => setEditing({ ...editing, displayName: e.target.value })} maxLength={100} required />
            </label>
            {editing.role && (
              <label className="field"><span>Role</span>
                <select className="input" value={editing.role} onChange={(e) => setEditing({ ...editing, role: e.target.value })}>
                  <option value="staff">Staff</option>
                  <option value="owner">Owner</option>
                </select>
              </label>
            )}
          </div>
          <div className="form-actions">
            <button className="btn" type="submit">Save changes</button>
            <button className="btn btn-ghost" type="button" onClick={() => setEditing(null)}>Cancel</button>
          </div>
        </form>
      )}

      <div className="table-wrap">
        <table className="table users-table">
          <thead><tr><th>Name</th><th>Role</th><th>Status</th><th>Last login</th><th /></tr></thead>
          <tbody>
            {users?.map((u) => {
              const self = u.id === me?.id;
              return (
                <tr key={u.id}>
                  <td>
                    <div className="stack">
                      <strong>{u.displayName}</strong>
                      <span className="sub">{u.username}{self ? ' (you)' : ''}</span>
                    </div>
                  </td>
                  <td><span className={`chip${u.role === 'owner' ? ' chip-accent' : ''}`}>{u.role === 'owner' ? 'Owner' : 'Staff'}</span></td>
                  <td><span className={`chip${u.status === 'active' ? '' : ' chip-off'}`}>{u.status === 'active' ? 'Active' : 'Disabled'}</span></td>
                  <td>{u.lastLoginAt ? shortDate(u.lastLoginAt) : 'Never'}</td>
                  <td className="num">
                    <div className="row-actions">
                      <button className="btn btn-ghost btn-sm" onClick={() => openEdit(u)}>Edit</button>
                      <button className="btn btn-ghost btn-sm" onClick={() => setResetting({ user: u, password: '' })}>Reset password</button>
                      {!self && (u.status === 'active'
                        ? <button className="btn btn-danger btn-sm" onClick={() => setStatus(u, 'disabled')}>Disable</button>
                        : <button className="btn btn-ghost btn-sm" onClick={() => setStatus(u, 'active')}>Enable</button>)}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {users && users.length === 0 && <p className="empty">No users yet.</p>}
      </div>

      {resetting && (
        <div className="dialog-back" onClick={() => setResetting(null)}>
          <form className="dialog" onSubmit={resetPassword} onClick={(e) => e.stopPropagation()}>
            <h2>Reset password</h2>
            <p className="page-sub" style={{ marginBottom: '1rem' }}>New password for {resetting.user.displayName}</p>
            <label className="field"><span>New password</span>
              <input className="input" type="password" value={resetting.password} onChange={(e) => setResetting({ ...resetting, password: e.target.value })} minLength={8} autoComplete="new-password" autoFocus required />
              <small className="field-hint">At least 8 characters.</small>
            </label>
            <div className="form-actions">
              <button className="btn" type="submit">Set password</button>
              <button className="btn btn-ghost" type="button" onClick={() => setResetting(null)}>Cancel</button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}
