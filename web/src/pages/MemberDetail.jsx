import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api/client.js';
import { useAuth } from '../auth/AuthContext.jsx';
import BackLink from '../components/BackLink.jsx';
import StatusBadge from '../components/StatusBadge.jsx';
import { Overview, MembershipTab, NotesTab, ActivityTab, Placeholder, FeesTab } from './memberTabs.jsx';

const TABS = ['Overview', 'Fees', 'Membership', 'Attendance', 'Notes', 'Activity'];

export default function MemberDetail() {
  const { id } = useParams();
  const { user } = useAuth();
  const isOwner = user?.role === 'owner';
  const [member, setMember] = useState(null);
  const [tab, setTab] = useState('Overview');
  const [error, setError] = useState('');
  const [freezing, setFreezing] = useState(null); // null or { days, reason }

  useEffect(() => {
    let cancelled = false;
    setMember(null);
    setError('');
    setFreezing(null);
    api(`/members/${id}`)
      .then((d) => { if (!cancelled) setMember(d.member); })
      .catch((e) => { if (!cancelled) setError(e.message); });
    return () => { cancelled = true; };
  }, [id]);

  async function act(action, body) {
    setError('');
    try {
      const d = await api(`/members/${id}/${action}`, { method: 'POST', ...(body ? { body } : {}) });
      setMember(d.member);
      setFreezing(null);
    } catch (err) {
      setError(err.message);
    }
  }

  if (!member) return error ? <p className="error">{error}</p> : <p className="page-sub">Loading…</p>;

  const s = member.lifecycleStatus;
  const confirmThen = (msg, fn) => () => { if (window.confirm(msg)) fn(); };

  return (
    <>
      <div className="profile-slab">
        <BackLink to="/members">Members</BackLink>
        <div className="profile-head">
          <div>
            <h1 className="profile-name">{member.name}</h1>
            <p className="profile-meta">
              <span className="profile-code">{member.memberCode}</span>
              <StatusBadge status={member.status} />
              {member.blocked && <StatusBadge status={s} />}
              {member.membership?.expiryDate && member.membership.daysLeft !== null && (
                <span>{member.membership.daysLeft >= 0 ? `${member.membership.daysLeft} days left` : `${-member.membership.daysLeft} days over`}</span>
              )}
            </p>
          </div>
          <div className="page-actions">
            <Link className="btn btn-ghost btn-sm" to={`/members/${id}/edit`}>Edit</Link>
            {['active', 'grace'].includes(s) && (
              <button className="btn btn-ghost btn-sm" onClick={() => setFreezing({ days: '7', reason: '' })}>Freeze</button>
            )}
            {s === 'frozen' && <button className="btn btn-ghost btn-sm" onClick={() => act('unfreeze')}>Unfreeze</button>}
            {s !== 'inactive' && s !== 'frozen' && (
              <button className="btn btn-ghost btn-sm" onClick={confirmThen('Deactivate this member?', () => act('deactivate'))}>Deactivate</button>
            )}
            {s === 'inactive' && <button className="btn btn-ghost btn-sm" onClick={() => act('reactivate')}>Reactivate</button>}
            {isOwner && !member.blocked && (
              <button className="btn btn-danger btn-sm" onClick={confirmThen('Block this member from entry?', () => act('block'))}>Block</button>
            )}
            {isOwner && member.blocked && <button className="btn btn-ghost btn-sm" onClick={() => act('unblock')}>Unblock</button>}
          </div>
        </div>
        {error && <p className="error" style={{ marginTop: '1rem' }}>{error}</p>}
      </div>

      {freezing && (
        <div className="dialog-back" role="dialog" aria-label="Freeze member">
          <form
            className="dialog"
            onSubmit={(e) => {
              e.preventDefault();
              act('freeze', { days: Number(freezing.days), reason: freezing.reason || undefined });
            }}
          >
            <h2>Freeze membership</h2>
            {error && <p className="error" role="alert">{error}</p>}
            <label className="field"><span>Days</span>
              <input className="input" type="number" min="1" max="365" value={freezing.days}
                onChange={(e) => setFreezing({ ...freezing, days: e.target.value })} />
            </label>
            <label className="field"><span>Reason</span>
              <input className="input" value={freezing.reason} onChange={(e) => setFreezing({ ...freezing, reason: e.target.value })} />
            </label>
            <div className="form-actions">
              <button className="btn" type="submit">Freeze member</button>
              <button className="btn btn-ghost" type="button" onClick={() => { setFreezing(null); setError(''); }}>Cancel</button>
            </div>
          </form>
        </div>
      )}

      <div className="tabs" role="tablist">
        {TABS.map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} className={`tab${tab === t ? ' active' : ''}`} onClick={() => setTab(t)}>
            {t}
          </button>
        ))}
      </div>

      {tab === 'Overview' && <Overview member={member} />}
      {tab === 'Fees' && (
        <FeesTab
          memberId={id}
          memberName={member.name}
          onChanged={() => api(`/members/${id}`).then((d) => setMember(d.member)).catch(() => {})}
        />
      )}
      {tab === 'Membership' && <MembershipTab member={member} />}
      {tab === 'Attendance' && <Placeholder text="Attendance appears once the fingerprint device is connected." />}
      {tab === 'Notes' && <NotesTab memberId={id} />}
      {tab === 'Activity' && <ActivityTab memberId={id} />}
    </>
  );
}
