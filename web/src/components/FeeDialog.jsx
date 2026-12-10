import { useEffect, useState } from 'react';
import { api } from '../api/client.js';
import { useAuth } from '../auth/AuthContext.jsx';
import { money, shortDate } from '../lib/format.js';

const EMPTY = { paid: '', accountId: '', kind: 'percent', value: '', coupon: '', waiveLateFee: false, waiveBalance: false, note: '' };

/** Confirm a fee tick. Defaults to the full amount, the cash book and today. */
export default function FeeDialog({ memberId, memberName, onClose, onDone }) {
  const { user } = useAuth();
  const isOwner = user?.role === 'owner';
  const [f, setF] = useState(EMPTY);
  const [more, setMore] = useState(false);
  const [accounts, setAccounts] = useState([]);
  const [quote, setQuote] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });

  // Fields that change the price are sent to the quote; "paid" is not.
  const priceBody = () => {
    const b = {};
    if (f.coupon.trim()) b.couponCode = f.coupon.trim();
    else if (f.value !== '') b.discount = { kind: f.kind, value: Number(f.value) };
    if (f.waiveLateFee) b.waiveLateFee = true;
    return b;
  };
  const collectBody = () => {
    const b = priceBody();
    if (quote) b.expectedExpiry = quote.currentExpiry ?? null;
    if (f.paid !== '') b.paid = Number(f.paid);
    if (f.accountId) b.accountId = Number(f.accountId);
    if (f.waiveBalance) b.waiveBalance = true;
    if (f.note.trim()) b.note = f.note.trim();
    return b;
  };

  useEffect(() => {
    api('/accounts').then((d) => setAccounts(d.accounts.filter((a) => a.active))).catch(() => {});
  }, []);

  useEffect(() => {
    let off = false;
    const timer = setTimeout(() => {
      api(`/fees/members/${memberId}/quote`, { method: 'POST', body: priceBody() })
        .then((d) => { if (!off) { setQuote(d.quote); setError(''); } })
        .catch((e) => { if (!off) setError(e.message); });
    }, 200);
    return () => { off = true; clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [memberId, f.kind, f.value, f.coupon, f.waiveLateFee]);

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const d = await api(`/fees/members/${memberId}/collect`, { method: 'POST', body: collectBody() });
      onDone(d.payment);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  const amount = f.paid !== '' ? Number(f.paid) : quote?.amountDue ?? 0;

  return (
    <div className="dialog-back" role="dialog" aria-label="Collect fee">
      <form className="dialog dialog-wide" onSubmit={submit}>
        <h2>Collect fee</h2>
        <p className="page-sub" style={{ marginTop: '-0.5rem' }}>{memberName}</p>
        {error && <p className="error" role="alert">{error}</p>}

        {quote && (
          <dl className="breakdown">
            {quote.admissionFee > 0 && <div><dt>Admission fee</dt><dd>{money(quote.admissionFee)}</dd></div>}
            <div><dt>Monthly fee</dt><dd>{money(quote.baseFee)}</dd></div>
            {quote.trainerFee > 0 && <div><dt>Trainer fee</dt><dd>{money(quote.trainerFee)}</dd></div>}
            {quote.discount > 0 && <div><dt>Discount</dt><dd>- {money(quote.discount)}</dd></div>}
            {quote.lateFee > 0 && <div><dt>Late fee</dt><dd>{money(quote.lateFee)}</dd></div>}
            <div className="breakdown-total"><dt>Amount due</dt><dd>{money(quote.amountDue)}</dd></div>
            {quote.outstanding > 0 && <div><dt>Earlier balance (collected separately)</dt><dd>{money(quote.outstanding)}</dd></div>}
            <div className="breakdown-note"><dt>Paid up to</dt><dd>{shortDate(quote.newExpiry)}</dd></div>
          </dl>
        )}

        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setMore(!more)} aria-expanded={more}>
          {more ? 'Hide adjustments' : 'Adjust'}
        </button>

        {more && (
          <div className="form-grid" style={{ marginTop: '1rem' }}>
            <label className="field"><span>Amount received</span>
              <input className="input" type="number" min="0" step="0.01" value={f.paid} onChange={set('paid')} placeholder={quote ? String(quote.amountDue) : ''} />
            </label>
            <label className="field"><span>Account</span>
              <select className="input" value={f.accountId} onChange={set('accountId')}>
                <option value="">Cash book</option>
                {accounts.filter((a) => a.type === 'bank' || a.type === 'mobile_wallet').map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            </label>
            <label className="field"><span>Coupon code</span>
              <input className="input" value={f.coupon} onChange={set('coupon')} />
            </label>
            <label className="field"><span>Discount</span>
              <div className="inline-pair">
                <select className="input" value={f.kind} onChange={set('kind')} disabled={!!f.coupon.trim()}>
                  <option value="percent">%</option><option value="flat">Rs</option>
                </select>
                <input className="input" type="number" min="0" step="0.01" value={f.value} onChange={set('value')} disabled={!!f.coupon.trim()} aria-label="Discount value" />
              </div>
            </label>
            <label className="field full"><span>Note</span>
              <input className="input" value={f.note} onChange={set('note')} />
            </label>
            {isOwner && (
              <>
                <label className="check"><input type="checkbox" checked={f.waiveLateFee} onChange={set('waiveLateFee')} /> Waive late fee</label>
                <label className="check"><input type="checkbox" checked={f.waiveBalance} onChange={set('waiveBalance')} /> Waive any unpaid balance</label>
              </>
            )}
          </div>
        )}

        <div className="form-actions">
          <button className="btn" type="submit" disabled={busy || !quote}>{`Collect ${money(amount)}`}</button>
          <button className="btn btn-ghost" type="button" onClick={onClose}>Cancel</button>
        </div>
      </form>
    </div>
  );
}
