const HIDDEN_FOR_STAFF = new Set(['commission', 'trainerCommissionPct', 'bridgeApiKey']);

function strip(value) {
  if (Array.isArray(value)) return value.map(strip);
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) if (!HIDDEN_FOR_STAFF.has(k)) out[k] = strip(v);
    return out;
  }
  return value;
}

/** Router middleware: drops trainer commission figures from every JSON response sent to staff. */
export function hideCommissionFromStaff(req, res, next) {
  if (req.user?.role === 'staff') {
    const json = res.json.bind(res);
    res.json = (body) => json(strip(body));
  }
  next();
}
