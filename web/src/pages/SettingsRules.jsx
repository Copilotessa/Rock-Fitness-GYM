import useSettingsDraft from './useSettingsDraft.js';

const FIELDS = [
  ['graceDays', 'Grace days', 'Days after expiry before a late fee applies', '1'],
  ['trialDays', 'Trial days', 'Days a new member can train before paying', '1'],
  ['freezeDaysPerYear', 'Freeze days per year', 'Most days one member can freeze in a year', '1'],
  ['lateFeeFlat', 'Late fee (flat)', 'One-off charge once the grace period ends, in Rs', 'any'],
  ['lateFeePerDay', 'Late fee (per day)', 'Extra charge for each day past the grace period, in Rs', 'any'],
  ['staffDiscountPct', 'Staff discount limit (%)', 'Largest discount staff may give on a fee', 'any'],
];
const KEYS = FIELDS.map((f) => f[0]);

function toBody(draft) {
  const body = {};
  for (const k of KEYS) {
    const raw = String(draft[k] ?? '').trim();
    if (raw === '' || Number.isNaN(Number(raw))) throw new Error('Enter a number');
    body[k] = Number(raw);
  }
  return body;
}

export default function SettingsRules() {
  const { draft, set, save, error, saved, busy } = useSettingsDraft(KEYS, toBody);
  if (!draft) return error ? <p className="error">{error}</p> : null;

  return (
    <form className="card form-card settings-form" onSubmit={save}>
      <div className="form-grid">
        {FIELDS.map(([key, label, hint, step]) => (
          <label className="field" key={key}><span>{label}</span>
            <input className="input" type="number" min="0" step={step} inputMode="decimal" value={draft[key]} onChange={(e) => set(key, e.target.value)} />
            <small className="field-hint">{hint}</small>
          </label>
        ))}
      </div>
      {error && <p className="error">{error}</p>}
      <div className="form-actions">
        <button className="btn" type="submit" disabled={busy}>Save changes</button>
        {saved && <span className="saved-note" role="status">Saved</span>}
      </div>
    </form>
  );
}
