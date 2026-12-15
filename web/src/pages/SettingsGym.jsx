import { useState } from 'react';
import useSettingsDraft from './useSettingsDraft.js';

const KEYS = ['gymName', 'gymAddress', 'gymPhone', 'receiptFooter', 'gymLogo'];
const MAX_LOGO = 100 * 1024;

export default function SettingsGym() {
  const { draft, set, save, error, saved, busy } = useSettingsDraft(KEYS);
  const [logoError, setLogoError] = useState('');
  const [linkCopied, setLinkCopied] = useState(false);
  const registerLink = `${window.location.origin}/register`;

  function copyRegisterLink() {
    navigator.clipboard.writeText(registerLink);
    setLinkCopied(true);
    setTimeout(() => setLinkCopied(false), 2000);
  }

  function pickLogo(e) {
    const file = e.target.files?.[0];
    setLogoError('');
    if (!file) return;
    if (file.size > MAX_LOGO) { setLogoError('Logo must be under 100 KB'); e.target.value = ''; return; }
    const reader = new FileReader();
    reader.onload = () => set('gymLogo', String(reader.result));
    reader.onerror = () => setLogoError('Could not read that file');
    reader.readAsDataURL(file);
  }

  if (!draft) return error ? <p className="error">{error}</p> : null;
  const f = (k) => (e) => set(k, e.target.value);

  return (
    <form className="card form-card settings-form" onSubmit={save}>
      <div className="form-grid">
        <label className="field"><span>Gym name</span>
          <input className="input" value={draft.gymName} onChange={f('gymName')} maxLength={80} required />
        </label>
        <label className="field"><span>Phone</span>
          <input className="input" value={draft.gymPhone} onChange={f('gymPhone')} maxLength={40} />
        </label>
        <label className="field full"><span>Address</span>
          <input className="input" value={draft.gymAddress} onChange={f('gymAddress')} maxLength={200} />
        </label>
        <label className="field full"><span>Receipt footer</span>
          <input className="input" value={draft.receiptFooter} onChange={f('receiptFooter')} maxLength={200} />
          <small className="field-hint">Printed at the bottom of every receipt.</small>
        </label>
        <div className="field full">
          <label htmlFor="gym-logo"><span>Logo</span></label>
          <div className="logo-pick">
            {draft.gymLogo ? <img className="logo-preview" src={draft.gymLogo} alt="Logo preview" /> : <div className="logo-preview" aria-hidden="true" />}
            <input id="gym-logo" className="input" type="file" accept="image/png,image/jpeg,image/webp" onChange={pickLogo} />
            {draft.gymLogo && <button type="button" className="btn btn-ghost" onClick={() => set('gymLogo', '')}>Remove logo</button>}
          </div>
          <small className="field-hint">PNG, JPEG or WebP, under 100 KB. Shown on receipts.</small>
        </div>
        <div className="field full">
          <label htmlFor="register-link"><span>Self-registration link</span></label>
          <div className="logo-pick">
            <input id="register-link" className="input" value={registerLink} readOnly onFocus={(e) => e.target.select()} />
            <button type="button" className="btn btn-ghost" onClick={copyRegisterLink}>{linkCopied ? 'Copied' : 'Copy'}</button>
          </div>
          <small className="field-hint">Share this link so new members can submit their own signup request.</small>
        </div>
      </div>
      {logoError && <p className="error">{logoError}</p>}
      {error && <p className="error">{error}</p>}
      <div className="form-actions">
        <button className="btn" type="submit" disabled={busy}>Save changes</button>
        {saved && <span className="saved-note" role="status">Saved</span>}
      </div>
    </form>
  );
}
