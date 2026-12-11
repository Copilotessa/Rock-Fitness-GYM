import { useEffect, useState } from 'react';
import PageHeader from '../components/PageHeader.jsx';
import StatCard from '../components/StatCard.jsx';
import { api, fetchBlobUrl } from '../api/client.js';
import { money } from '../lib/format.js';

export default function RegistrationRequests() {
  const [requests, setRequests] = useState([]);
  const [error, setError] = useState('');
  const [proofUrls, setProofUrls] = useState({});

  async function load() {
    try {
      const data = await api('/registration-requests?status=pending');
      setRequests(data.requests);
    } catch (err) {
      setError(err.message);
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function viewProof(id) {
    if (proofUrls[id]) return;
    const url = await fetchBlobUrl(`/registration-requests/${id}/proof`);
    setProofUrls((m) => ({ ...m, [id]: url }));
  }

  async function approve(id) {
    try {
      await api(`/registration-requests/${id}/approve`, { method: 'POST' });
      await load();
    } catch (err) {
      setError(err.message);
    }
  }

  async function reject(id) {
    const reason = window.prompt('Reason for rejecting this request:');
    if (!reason) return;
    try {
      await api(`/registration-requests/${id}/reject`, { method: 'POST', body: { reason } });
      await load();
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <div className="content">
      <PageHeader title="Registration Requests" sub="Review self-registrations and approve or reject them" />
      {error && <p className="error">{error}</p>}
      <div className="stat-strip stat-board">
        <StatCard label="Pending" value={requests.length} lead />
      </div>
      <div className="tile-grid">
        {requests.map((r) => (
          <div key={r.id} className="tile">
            <div className="tile-top">
              <div className="tile-name">{r.name}</div>
              <div className="chip">{money(r.amountDue)}</div>
            </div>
            <div>{r.phone}</div>
            <div><strong>{r.packageName}</strong> — paid into {r.accountName}</div>
            {proofUrls[r.id] ? (
              <img src={proofUrls[r.id]} alt="Payment proof" style={{ maxWidth: '100%' }} />
            ) : (
              <button type="button" className="btn-ghost btn-sm" onClick={() => viewProof(r.id)}>
                View proof
              </button>
            )}
            <div className="form-actions">
              <button type="button" className="btn btn-sm" onClick={() => approve(r.id)}>Approve</button>
              <button type="button" className="btn-ghost btn-sm" onClick={() => reject(r.id)}>Reject</button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
