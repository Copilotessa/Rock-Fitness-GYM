import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { api, download } from '../api/client.js';
import PageHeader from '../components/PageHeader.jsx';
import useGym from '../hooks/useGym.js';
import { money, shortDate } from '../lib/format.js';

const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = () => ymd(new Date());
const monthStart = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-01`; };

const STATUSES = ['trial', 'active', 'grace', 'expired', 'frozen', 'inactive'];
const isNum = (c) => c.type === 'money' || c.type === 'int';
const cell = (type, v) => {
  if (v === null || v === undefined || v === '') return type === 'text' ? '' : '—';
  if (type === 'money') return money(v);
  if (type === 'date') return shortDate(v);
  return String(v);
};

export default function ReportView() {
  const { name } = useParams();
  const gym = useGym();
  const [meta, setMeta] = useState(null);
  const [range, setRange] = useState({ from: monthStart(), to: today() });
  const [filters, setFilters] = useState({ accountId: '', trainerId: '', headId: '', status: '' });
  const [options, setOptions] = useState({ accounts: [], trainers: [], heads: [] });
  const [report, setReport] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setMeta(null);
    setReport(null);
    setError('');
    api('/reports')
      .then((d) => {
        const m = d.reports.find((r) => r.name === name);
        if (!m) { setError('Report not found'); return; }
        setMeta(m);
        if (name === 'cash-bank-ledger') api('/accounts').then((a) => setOptions((o) => ({ ...o, accounts: a.accounts }))).catch(() => {});
        if (name === 'trainer-commission') api('/trainers').then((t) => setOptions((o) => ({ ...o, trainers: t.trainers }))).catch(() => {});
        if (name === 'expense-summary') api('/expenses/heads').then((h) => setOptions((o) => ({ ...o, heads: h.heads }))).catch(() => {});
      })
      .catch((e) => setError(e.message));
  }, [name]);

  const needsAccount = name === 'cash-bank-ledger';
  const ready = Boolean(meta) && (!needsAccount || Boolean(filters.accountId));

  const query = (extra = {}) => {
    const qs = new URLSearchParams(extra);
    if (meta?.usesRange) { qs.set('from', range.from); qs.set('to', range.to); }
    const applies = {
      accountId: needsAccount,
      trainerId: name === 'trainer-commission',
      headId: name === 'expense-summary',
      status: name === 'member-list',
    };
    Object.entries(filters).forEach(([k, v]) => { if (v && applies[k]) qs.set(k, v); });
    return qs.toString();
  };

  const path = (qs) => (qs ? `/reports/${name}?${qs}` : `/reports/${name}`);

  useEffect(() => {
    if (!ready) return undefined;
    let live = true;
    setError('');
    api(path(query()))
      .then((d) => { if (live) setReport(d.report); })
      .catch((e) => { if (live) { setReport(null); setError(e.message); } });
    return () => { live = false; };
  }, [ready, name, range, filters]); // eslint-disable-line react-hooks/exhaustive-deps

  async function exportXlsx() {
    setError('');
    setBusy(true);
    try { await download(path(query({ format: 'xlsx' })), `${name}.xlsx`); } catch (e) { setError(e.message); }
    setBusy(false);
  }

  const setF = (k) => (e) => setFilters({ ...filters, [k]: e.target.value });
  const title = report?.title ?? meta?.title ?? 'Report';
  const sub = meta?.usesRange ? `${shortDate(range.from)} to ${shortDate(range.to)}` : `As of ${shortDate(today())}`;

  return (
    <>
      <div className="no-print-block">
        <PageHeader title={title} sub={meta ? sub : undefined} back={{ to: '/reports', label: 'Reports' }} />
      </div>
      <div className="print-only report-print-head">
        <strong>{gym.name}</strong>
        <p>{title}</p>
        <p>{sub}</p>
      </div>
      {error && <p className="error">{error}</p>}

      {meta && (
        <div className="no-print report-controls">
          {meta.usesRange && (
            <>
              <label className="field"><span>From</span>
                <input className="input" type="date" value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} />
              </label>
              <label className="field"><span>To</span>
                <input className="input" type="date" value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} />
              </label>
            </>
          )}
          {needsAccount && (
            <label className="field"><span>Account</span>
              <select className="input" value={filters.accountId} onChange={setF('accountId')}>
                <option value="">Choose an account</option>
                {options.accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            </label>
          )}
          {name === 'trainer-commission' && (
            <label className="field"><span>Trainer</span>
              <select className="input" value={filters.trainerId} onChange={setF('trainerId')}>
                <option value="">All trainers</option>
                {options.trainers.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
            </label>
          )}
          {name === 'expense-summary' && (
            <label className="field"><span>Head</span>
              <select className="input" value={filters.headId} onChange={setF('headId')}>
                <option value="">All heads</option>
                {options.heads.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}
              </select>
            </label>
          )}
          {name === 'member-list' && (
            <label className="field"><span>Status</span>
              <select className="input" value={filters.status} onChange={setF('status')}>
                <option value="">All statuses</option>
                {STATUSES.map((s) => <option key={s} value={s}>{s.charAt(0).toUpperCase() + s.slice(1)}</option>)}
              </select>
            </label>
          )}
          <div className="report-actions">
            <button className="btn" onClick={exportXlsx} disabled={!ready || busy}>Export Excel</button>
            <button className="btn btn-ghost" onClick={() => window.print()} disabled={!report}>Print</button>
          </div>
        </div>
      )}

      {needsAccount && meta && !filters.accountId && <p className="empty no-print">Choose an account to see its ledger.</p>}

      {report && (
        <div className="table-wrap report-table">
          <table className="table">
            <thead>
              <tr>{report.columns.map((c) => <th key={c.key} className={isNum(c) ? 'num' : undefined}>{c.label}</th>)}</tr>
            </thead>
            <tbody>
              {report.rows.map((r, i) => (
                <tr key={i}>{report.columns.map((c) => <td key={c.key} className={isNum(c) ? 'num' : undefined}>{cell(c.type, r[c.key])}</td>)}</tr>
              ))}
            </tbody>
            {report.totals && report.rows.length > 0 && (
              <tfoot>
                <tr>
                  {report.columns.map((c, i) => (
                    <td key={c.key} className={isNum(c) ? 'num' : undefined}>
                      <strong>{report.totals[c.key] !== undefined ? cell(c.type, report.totals[c.key]) : (i === 0 ? 'Total' : '')}</strong>
                    </td>
                  ))}
                </tr>
              </tfoot>
            )}
          </table>
          {report.rows.length === 0 && <p className="empty">No records for this period.</p>}
        </div>
      )}
    </>
  );
}
