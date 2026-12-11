import { useEffect, useRef, useState } from 'react';
import PageHeader from '../components/PageHeader.jsx';
import StatCard from '../components/StatCard.jsx';
import { api, fetchBlobUrl } from '../api/client.js';
import { money } from '../lib/format.js';

export default function RegistrationRequests() {
  const [requests, setRequests] = useState([]);
  const [error, setError] = useState('');
  const [proofUrls, setProofUrls] = useState({});
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState(null);

  async function load() {
    try {
      const data = await api('/registration-requests?status=pending');
      setRequests(data.requests);
      setError('');
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  const proofUrlsRef = useRef(proofUrls);
  proofUrlsRef.current = proofUrls;

  useEffect(() => {
    return () => {
      Object.values(proofUrlsRef.current).forEach((url) => URL.revokeObjectURL(url));
    };
  }, []);

  async function viewProof(id) {
    if (proofUrls[id]) return;
    try {
      const url = await fetchBlobUrl(`/registration-requests/${id}/proof`);
      setProofUrls((m) => ({ ...m, [id]: url }));
    } catch (err) {
      setError(err.message);
    }
  }

  async function approve(id) {
    setBusyId(id);
    try {
      await api(`/registration-requests/${id}/approve`, { method: 'POST' });
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyId(null);
    }
  }

  async function reject(id) {
    const reason = window.prompt('Reason for rejecting this request:');
    if (reason === null) return;
    if (!reason) {
      setError('Please provide a reason for rejecting this request.');
      return;
    }
    setBusyId(id);
    try {
      await api(`/registration-requests/${id}/reject`, { method: 'POST', body: { reason } });
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="content">
      <PageHeader title="Registration Requests" sub="Review self-registrations and approve or reject them" />
      {error && <p className="error">{error}</p>}
      <div className="stat-strip stat-board">
        <StatCard label="Pending" value={requests.length} lead />
      </div>
      {loading ? (
        <p>Loading requests…</p>
      ) : requests.length === 0 ? (
        <p>No pending requests right now.</p>
      ) : (
        <div className="tile-grid">
          {requests.map((r) => (
            <div key={r.id} className="tile">
              <div className="tile-top">
                <div className="tile-name">{r.name}</div>
                <div className="chip">{money(r.amountDue)}</div>
              </div>
              <div>{r.phone}</div>
              <div><strong>{r.packageName}</strong> — paid into {r.accountName}</div>
              {!r.hasProof ? (
                <p className="chip">Cash payment — no proof</p>
              ) : proofUrls[r.id] ? (
                <img src={proofUrls[r.id]} alt="Payment proof" style={{ maxWidth: '100%' }} />
              ) : (
                <button type="button" className="btn-ghost btn-sm" onClick={() => viewProof(r.id)}>
                  View proof
                </button>
              )}
              <div className="form-actions">
                <button type="button" className="btn btn-sm" disabled={busyId === r.id} onClick={() => approve(r.id)}>
                  Approve
                </button>
                <button type="button" className="btn-ghost btn-sm" disabled={busyId === r.id} onClick={() => reject(r.id)}>
                  Reject
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
