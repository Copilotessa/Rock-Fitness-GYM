import { useAuth } from '../auth/AuthContext.jsx';
import useSettingsDraft from './useSettingsDraft.js';

const KEYS = ['bridgeApiKey', 'lastBridgeSeenAt'];

function toBody(draft) {
  return { bridgeApiKey: String(draft.bridgeApiKey ?? '').trim() };
}

function generateKey() {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function bridgeHealth(lastBridgeSeenAt) {
  if (!lastBridgeSeenAt) return { label: 'Never connected', ok: false };
  const ageMs = Date.now() - new Date(lastBridgeSeenAt).getTime();
  if (ageMs <= 60_000) return { label: `Connected (last seen ${Math.round(ageMs / 1000)}s ago)`, ok: true };
  return { label: `Offline (last seen ${new Date(lastBridgeSeenAt).toLocaleString()})`, ok: false };
}

export default function SettingsDevice() {
  const { user } = useAuth();
  const isOwner = user?.role === 'owner';
  const { draft, set, save, error, saved, busy } = useSettingsDraft(KEYS, toBody);
  if (!draft) return error ? <p className="error">{error}</p> : null;

  const health = bridgeHealth(draft.lastBridgeSeenAt);

  return (
    <div className="card form-card settings-form">
      <h2>Fingerprint bridge</h2>
      <p className={health.ok ? 'status-ok' : 'status-warn'} role="status">{health.label}</p>

      {isOwner ? (
        <form onSubmit={save}>
          <div className="form-grid">
            <label className="field"><span>Bridge API key</span>
              <input className="input" value={draft.bridgeApiKey ?? ''} onChange={(e) => set('bridgeApiKey', e.target.value)} />
            </label>
            <div className="field-row">
              <button className="btn btn-secondary" type="button" onClick={() => set('bridgeApiKey', generateKey())}>Generate</button>
            </div>
            <small className="field-hint">Paste this into the bridge's local .env as BRIDGE_API_KEY, on the gym PC running the bridge.</small>
          </div>
          {error && <p className="error">{error}</p>}
          <div className="form-actions">
            <button className="btn" type="submit" disabled={busy}>Save changes</button>
            {saved && <span className="saved-note" role="status">Saved</span>}
          </div>
        </form>
      ) : (
        <p className="field-hint">Only the gym owner can view or change the bridge API key.</p>
      )}
    </div>
  );
}
