import { useEffect, useState } from 'react';
import { api } from '../api/client.js';

// Loads GET /settings, keeps a local draft of this tab's keys, saves only those keys.
export default function useSettingsDraft(keys, toBody = (d) => d) {
  const [draft, setDraft] = useState(null);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api('/settings')
      .then((d) => setDraft(Object.fromEntries(keys.map((k) => [k, d.settings[k] ?? '']))))
      .catch((e) => setError(e.message));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const set = (k, v) => { setSaved(false); setDraft((d) => ({ ...d, [k]: v })); };

  async function save(e) {
    e.preventDefault();
    setError('');
    setSaved(false);
    let body;
    try { body = toBody(draft); } catch (err) { setError(err.message); return; }
    setBusy(true);
    try {
      const res = await api('/settings', { method: 'PATCH', body });
      setDraft(Object.fromEntries(keys.map((k) => [k, res.settings[k] ?? ''])));
      setSaved(true);
    } catch (err) { setError(err.message); }
    setBusy(false);
  }

  return { draft, set, save, error, saved, busy };
}
