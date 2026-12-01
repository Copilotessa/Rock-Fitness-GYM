import useSettingsDraft from './useSettingsDraft.js';

const KEYS = ['k50Host', 'k50Port'];

function toBody(draft) {
  const host = String(draft.k50Host ?? '').trim();
  const port = Number(draft.k50Port);
  if (Number.isNaN(port)) throw new Error('Enter a valid port number');
  return { k50Host: host, k50Port: port };
}

export default function SettingsDevice() {
  const { draft, set, save, error, saved, busy } = useSettingsDraft(KEYS, toBody);
  if (!draft) return error ? <p className="error">{error}</p> : null;

  return (
    <form className="card form-card settings-form" onSubmit={save}>
      <div className="form-grid">
        <label className="field"><span>Device host / IP</span>
          <input className="input" type="text" value={draft.k50Host} onChange={(e) => set('k50Host', e.target.value)} placeholder="192.168.1.201" />
          <small className="field-hint">IP address of the K50 fingerprint device on the gym's network</small>
        </label>
        <label className="field"><span>Device port</span>
          <input className="input" type="number" min="1" step="1" inputMode="numeric" value={draft.k50Port} onChange={(e) => set('k50Port', e.target.value)} />
          <small className="field-hint">Usually 4370</small>
        </label>
      </div>
      {error && <p className="error">{error}</p>}
      <div className="form-actions">
        <button className="btn" type="submit" disabled={busy}>Save changes</button>
        {saved && <span className="saved-note" role="status">Saved</span>}
      </div>
    </form>
  );
}
