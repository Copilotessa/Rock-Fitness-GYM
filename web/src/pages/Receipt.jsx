import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { api } from '../api/client.js';
import BackLink from '../components/BackLink.jsx';
import useGym from '../hooks/useGym.js';
import { money, shortDate } from '../lib/format.js';

export default function Receipt() {
  const { id } = useParams();
  const gym = useGym();
  const [p, setP] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    api(`/fees/payments/${id}`).then((d) => setP(d.payment)).catch((e) => setError(e.message));
  }, [id]);

  if (!p) return error ? <p className="error">{error}</p> : <p className="page-sub">Loading…</p>;

  const line = (label, value) => <div className="receipt-line"><span>{label}</span><span>{value}</span></div>;
  return (
    <>
      <div className="no-print">
        <BackLink to="/fees">Fees</BackLink>
        <button className="btn" onClick={() => window.print()}>Print receipt</button>
      </div>
      <article className="receipt">
        {gym.logo && <img className="receipt-logo" src={gym.logo} alt="" />}
        <h1 className="receipt-brand">{gym.name}</h1>
        {gym.address && <p className="receipt-meta receipt-gym">{gym.address}</p>}
        {gym.phone && <p className="receipt-meta receipt-gym">{gym.phone}</p>}
        <p className="receipt-meta">{p.receiptNo} · {shortDate(p.paidOn)}</p>
        {p.reversed && <p className="receipt-void">REVERSED{p.reverseReason ? `: ${p.reverseReason}` : ''}</p>}
        <p className="receipt-member"><strong>{p.memberName}</strong> {p.memberCode}</p>
        {p.admissionFee > 0 && line('Admission fee', money(p.admissionFee))}
        {p.baseFee > 0 && line('Monthly fee', money(p.baseFee))}
        {p.trainerFee > 0 && line('Trainer fee', money(p.trainerFee))}
        {p.discount > 0 && line('Discount', `- ${money(p.discount)}`)}
        {p.lateFee > 0 && line('Late fee', money(p.lateFee))}
        {line('Amount due', money(p.amountDue))}
        {line('Received', money(p.paid))}
        {p.waived > 0 && line('Waived', money(p.waived))}
        {p.balance > 0 && line('Balance owed', money(p.balance))}
        {p.cycleTo && line('Paid up to', shortDate(p.cycleTo))}
        <p className="receipt-meta">Received by {p.receivedBy} into {p.accountName}</p>
        {gym.footer && <p className="receipt-footer">{gym.footer}</p>}
      </article>
    </>
  );
}
