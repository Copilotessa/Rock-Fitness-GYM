import { useEffect, useState } from 'react';
import { useNavigate, useParams, Link } from 'react-router-dom';
import { api } from '../api/client.js';
import { useAuth } from '../auth/AuthContext.jsx';
import PageHeader from '../components/PageHeader.jsx';
import EnrollFingerprintStep from '../components/EnrollFingerprintStep.jsx';
import { PERIOD_LABELS, money } from '../lib/format.js';

const BLANK = {
  name: '', relativeName: '', gender: 'male', phone: '', nic: '', address: '',
  heightCm: '', weightKg: '', packageId: '', trainerId: '',
  admissionFee: '0', monthlyFee: '', trainerFee: '0', trainerCommissionPct: '0',
};

const numOrNull = (v) => (v === '' || v === null || v === undefined ? null : Number(v));

export default function MemberForm() {
  const { id } = useParams();
  const editing = Boolean(id);
  const navigate = useNavigate();
  const isOwner = useAuth()?.user?.role === 'owner';
  const [form, setForm] = useState(BLANK);
  const [packages, setPackages] = useState([]);
  const [trainers, setTrainers] = useState([]);
  const [original, setOriginal] = useState({ trainerId: '', trainerName: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [newMemberId, setNewMemberId] = useState(null);

  useEffect(() => {
    api('/packages').then((d) => setPackages(d.packages.filter((p) => p.active)));
    api('/trainers').then((d) => setTrainers(d.trainers));
    if (editing) {
      api(`/members/${id}`).then(({ member: m }) => {
        setOriginal({ trainerId: m.membership?.trainerId ?? '', trainerName: m.membership?.trainerName ?? '' });
        setForm({
          ...BLANK,
          name: m.name, relativeName: m.relativeName ?? '', gender: m.gender, phone: m.phone,
          nic: m.nic ?? '', address: m.address ?? '',
          heightCm: m.heightCm ?? '', weightKg: m.weightKg ?? '',
          trainerId: m.membership?.trainerId ?? '',
        });
      }).catch((e) => setError(e.message));
    }
  }, [editing, id]);

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  // Active trainers, plus the member's current one even if since deactivated.
  const trainerOptions = trainers.filter((t) => t.status === 'active' || String(t.id) === String(original.trainerId));
  if (original.trainerId && !trainerOptions.some((t) => String(t.id) === String(original.trainerId))) {
    trainerOptions.push({ id: original.trainerId, name: original.trainerName || `Trainer #${original.trainerId}` });
  }
  const fitting = packages.filter((p) => p.gender === 'any' || p.gender === form.gender);

  function pickGender(e) {
    const gender = e.target.value;
    const stillFits = packages.find((p) => String(p.id) === String(form.packageId) && (p.gender === 'any' || p.gender === gender));
    setForm({ ...form, gender, ...(stillFits ? {} : { packageId: '', monthlyFee: '' }) });
  }

  function pickPackage(e) {
    const pkg = packages.find((p) => String(p.id) === e.target.value);
    setForm({ ...form, packageId: e.target.value, monthlyFee: pkg ? String(pkg.price) : '' });
  }

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    const profile = {
      name: form.name, relativeName: form.relativeName || null, gender: form.gender, phone: form.phone,
      nic: form.nic || null, address: form.address || null,
      heightCm: numOrNull(form.heightCm), weightKg: numOrNull(form.weightKg),
    };
    try {
      if (editing) {
        const body = { ...profile };
        if (String(form.trainerId) !== String(original.trainerId)) {
          body.trainerId = form.trainerId ? Number(form.trainerId) : null;
        }
        await api(`/members/${id}`, { method: 'PATCH', body });
        navigate(`/members/${id}`);
      } else {
        const { member } = await api('/members', {
          method: 'POST',
          body: {
            ...profile,
            packageId: Number(form.packageId),
            trainerId: form.trainerId ? Number(form.trainerId) : null,
            admissionFee: Number(form.admissionFee || 0),
            monthlyFee: Number(form.monthlyFee),
            trainerFee: Number(form.trainerFee || 0),
            ...(isOwner ? { trainerCommissionPct: Number(form.trainerCommissionPct || 0) } : {}),
          },
        });
        setNewMemberId(member.id);
      }
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  if (newMemberId) {
    return (
      <>
        <PageHeader
          title="Add member"
          sub="Scan the member's fingerprint on the K50 device"
          back={{ to: '/members', label: 'Members' }}
        />
        <EnrollFingerprintStep
          memberId={newMemberId}
          deviceUserId={null}
          showSkip
          onDone={() => navigate(`/members/${newMemberId}`)}
        />
      </>
    );
  }

  return (
    <>
      <PageHeader
        title={editing ? 'Edit member' : 'Add member'}
        sub={editing ? form.name : 'New members start on a trial'}
        back={editing ? { to: `/members/${id}`, label: form.name || 'Member' } : { to: '/members', label: 'Members' }}
      />
      <form className="card form-card" onSubmit={submit}>
        {error && <p className="error">{error}</p>}

        <h2 className="form-section first">Personal</h2>
        <div className="form-grid">
          <label className="field"><span>Name</span>
            <input className="input" value={form.name} onChange={set('name')} required />
          </label>
          <label className="field"><span>Son / daughter / wife of</span>
            <input className="input" value={form.relativeName} onChange={set('relativeName')} />
          </label>
          <label className="field"><span>Gender</span>
            <select className="input" value={form.gender} onChange={pickGender}>
              <option value="male">Male</option><option value="female">Female</option>
            </select>
          </label>
          <label className="field"><span>Phone</span>
            <input className="input" value={form.phone} onChange={set('phone')} required />
          </label>
          <label className="field"><span>CNIC</span>
            <input className="input" value={form.nic} onChange={set('nic')} />
          </label>
          <label className="field"><span>Address</span>
            <input className="input" value={form.address} onChange={set('address')} />
          </label>
          <label className="field"><span>Height (cm)</span>
            <input className="input" type="number" value={form.heightCm} onChange={set('heightCm')} />
          </label>
          <label className="field"><span>Weight (kg)</span>
            <input className="input" type="number" value={form.weightKg} onChange={set('weightKg')} />
          </label>
        </div>

        <h2 className="form-section">Membership</h2>
        <div className="form-grid">
          {!editing && (
            <label className="field"><span>Package</span>
              <select className="input" value={form.packageId} onChange={pickPackage} required>
                <option value="">Choose…</option>
                {fitting.map((p) => (
                  <option key={p.id} value={p.id}>{p.name} · {PERIOD_LABELS[p.period]} · {money(p.price)}</option>
                ))}
              </select>
            </label>
          )}
          <label className="field"><span>Trainer</span>
            <select className="input" value={form.trainerId} onChange={set('trainerId')}>
              <option value="">No trainer</option>
              {trainerOptions.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </label>
          {!editing && (
            <>
              <label className="field"><span>Admission fee</span>
                <input className="input" type="number" min="0" value={form.admissionFee} onChange={set('admissionFee')} />
              </label>
              <label className="field"><span>Monthly fee</span>
                <input className="input" type="number" min="0" value={form.monthlyFee} onChange={set('monthlyFee')} required />
              </label>
              <label className="field"><span>Trainer fee</span>
                <input className="input" type="number" min="0" value={form.trainerFee} onChange={set('trainerFee')} />
              </label>
              {isOwner && (
                <label className="field"><span>Trainer commission %</span>
                  <input className="input" type="number" min="0" max="100" value={form.trainerCommissionPct} onChange={set('trainerCommissionPct')} />
                </label>
              )}
            </>
          )}
        </div>

        <div className="form-actions">
          <button className="btn" type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save member'}</button>
          <Link className="btn btn-ghost" to={editing ? `/members/${id}` : '/members'}>Cancel</Link>
        </div>
      </form>
    </>
  );
}
