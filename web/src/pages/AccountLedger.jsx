import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { api } from '../api/client.js';
import PageHeader from '../components/PageHeader.jsx';
import { money, shortDate } from '../lib/format.js';

export default function AccountLedger() {
  const { id } = useParams();
  const [range, setRange] = useState({ from: '', to: '' });
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const qs = new URLSearchParams();
    if (range.from) qs.set('from', range.from);
    if (range.to) qs.set('to', range.to);
    api(`/accounts/${id}/ledger?${qs}`).then(setData).catch((e) => setError(e.message));
  }, [id, range]);

  return (
    <>
      <PageHeader title={data?.account.name ?? 'Ledger'} sub="Every entry, oldest first" back={{ to: '/accounts', label: 'Accounts' }} />
      {error && <p className="error">{error}</p>}
      <div className="form-grid" style={{ maxWidth: 420, marginBottom: '1rem' }}>
        <label className="field"><span>From</span><input className="input" type="date" value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} /></label>
        <label className="field"><span>To</span><input className="input" type="date" value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} /></label>
      </div>
      {data && (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Date</th><th>Description</th><th className="num">In</th><th className="num">Out</th><th className="num">Balance</th></tr></thead>
            <tbody>
              <tr><td /><td>Opening balance</td><td /><td /><td className="num">{money(data.openingBalance)}</td></tr>
              {data.entries.map((e) => (
                <tr key={e.id}>
                  <td>{shortDate(e.date)}</td>
                  <td>{e.description}</td>
                  <td className="num">{e.credit ? money(e.credit) : ''}</td>
                  <td className="num">{e.debit ? money(e.debit) : ''}</td>
                  <td className="num">{money(e.balance)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {data.entries.length === 0 && <p className="empty">No entries in this range.</p>}
        </div>
      )}
    </>
  );
}
