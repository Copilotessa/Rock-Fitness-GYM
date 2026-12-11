import { useEffect, useState } from 'react';
import { api, apiForm } from '../api/client.js';
import { money, PERIOD_LABELS } from '../lib/format.js';

const BLANK = {
  name: '', relativeName: '', gender: 'male', phone: '', nic: '', address: '',
  heightCm: '', weightKg: '', packageId: '', accountId: '',
};

export default function Register() {
  const [packages, setPackages] = useState([]);
  const [accounts, setAccounts] = useState([]);
  const [form, setForm] = useState(BLANK);
  const [file, setFile] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  useEffect(() => {
    api('/public/packages').then((d) => setPackages(d.packages));
    api('/public/accounts').then((d) => setAccounts(d.accounts));
  }, []);

  const fitting = packages.filter((p) => !p.gender || p.gender === 'any' || p.gender === form.gender);
  const selectedPackage = packages.find((p) => p.id === Number(form.packageId));

  function update(key) {
    return (e) => setForm((f) => ({ ...f, [key]: e.target.value }));
  }

  function pickGender(e) {
    setForm((f) => ({ ...f, gender: e.target.value, packageId: '' }));
  }

  async function submit(e) {
    e.preventDefault();
    setError('');
    if (!file) {
      setError('Please attach a screenshot of your payment.');
      return;
    }
    setBusy(true);
    try {
      const body = new FormData();
      body.append('name', form.name);
      if (form.relativeName) body.append('relativeName', form.relativeName);
      body.append('gender', form.gender);
      body.append('phone', form.phone);
      if (form.nic) body.append('nic', form.nic);
      if (form.address) body.append('address', form.address);
      if (form.heightCm) body.append('heightCm', form.heightCm);
      if (form.weightKg) body.append('weightKg', form.weightKg);
      body.append('packageId', form.packageId);
      body.append('accountId', form.accountId);
      body.append('proofImage', file);
      await apiForm('/public/registration-requests', body);
      setDone(true);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <div className="register-page">
        <div className="card form-card">
          <h1>Thanks — we&apos;ll call you</h1>
          <p>Our staff will verify your payment and get in touch shortly.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="register-page">
      <form className="card form-card" onSubmit={submit}>
        <h1>Join Rock Fitness</h1>
        {error && <p className="error">{error}</p>}

        <h2 className="form-section first">Your details</h2>
        <div className="form-grid">
          <label className="field">
            Full name
            <input className="input" value={form.name} onChange={update('name')} required />
          </label>
          <label className="field">
            Relative&apos;s name
            <input className="input" value={form.relativeName} onChange={update('relativeName')} />
          </label>
          <label className="field">
            Gender
            <select className="input" value={form.gender} onChange={pickGender}>
              <option value="male">Male</option>
              <option value="female">Female</option>
            </select>
          </label>
          <label className="field">
            Phone
            <input className="input" value={form.phone} onChange={update('phone')} required />
          </label>
          <label className="field">
            NIC
            <input className="input" value={form.nic} onChange={update('nic')} />
          </label>
          <label className="field">
            Address
            <input className="input" value={form.address} onChange={update('address')} />
          </label>
          <label className="field">
            Height (cm)
            <input className="input" type="number" value={form.heightCm} onChange={update('heightCm')} />
          </label>
          <label className="field">
            Weight (kg)
            <input className="input" type="number" value={form.weightKg} onChange={update('weightKg')} />
          </label>
        </div>

        <h2 className="form-section">Package</h2>
        <div className="tile-grid">
          {fitting.map((p) => (
            <button
              type="button"
              key={p.id}
              className={`tile ${Number(form.packageId) === p.id ? 'tile-selected' : ''}`}
              onClick={() => setForm((f) => ({ ...f, packageId: String(p.id) }))}
            >
              <div className="tile-name">{p.name}</div>
              <div className="chip">{PERIOD_LABELS[p.period] ?? p.period}</div>
              <div>{money(p.price)}</div>
            </button>
          ))}
        </div>

        {selectedPackage && (
          <>
            <h2 className="form-section">Pay into this account</h2>
            <label className="field">
              Account
              <select className="input" value={form.accountId} onChange={update('accountId')} required>
                <option value="">Select an account</option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} — {a.provider ?? a.type} {a.accountNumber ?? ''}
                  </option>
                ))}
              </select>
            </label>
            <p>Amount to transfer: <strong>{money(selectedPackage.price)}</strong></p>

            <h2 className="form-section">Proof of payment</h2>
            <label className="field">
              Proof screenshot (JPEG, PNG, or WebP, max 5MB)
              <input
                className="input"
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              />
            </label>
          </>
        )}

        <div className="form-actions">
          <button className="btn" type="submit" disabled={busy || !form.packageId}>
            {busy ? 'Submitting…' : 'Submit'}
          </button>
        </div>
      </form>
    </div>
  );
}
