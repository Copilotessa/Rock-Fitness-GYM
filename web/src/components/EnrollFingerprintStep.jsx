import { useEffect, useRef, useState } from 'react';
import { api } from '../api/client.js';

const POLL_INTERVAL_MS = 2000;
const POLL_TIMEOUT_MS = 120000;

export default function EnrollFingerprintStep({ memberId, deviceUserId, showSkip = false, onDone }) {
  const [status, setStatus] = useState('idle');
  const [error, setError] = useState('');
  const intervalRef = useRef(null);
  const deadlineRef = useRef(null);

  function stopPolling() {
    clearInterval(intervalRef.current);
    intervalRef.current = null;
  }

  async function poll() {
    try {
      const { enrolled } = await api(`/members/${memberId}/enroll-fingerprint/status`);
      if (enrolled) {
        stopPolling();
        setStatus('enrolled');
        return;
      }
    } catch (err) {
      console.error('enrollment status check failed:', err.message);
    }
    if (Date.now() >= deadlineRef.current) {
      stopPolling();
      setStatus('timed-out');
    }
  }

  async function startEnroll() {
    setError('');
    setStatus('writing');
    try {
      await api(`/members/${memberId}/enroll-fingerprint`, { method: 'POST' });
    } catch (err) {
      setError(err.message);
      setStatus('idle');
      return;
    }
    setStatus('polling');
    deadlineRef.current = Date.now() + POLL_TIMEOUT_MS;
    intervalRef.current = setInterval(poll, POLL_INTERVAL_MS);
  }

  function cancelPolling() {
    stopPolling();
    setStatus('idle');
  }

  useEffect(() => () => stopPolling(), []);

  return (
    <div className="card">
      {error && <p className="error">{error}</p>}

      {status === 'idle' && (
        <div className="form-actions">
          <button className="btn btn-sm" onClick={startEnroll}>
            {deviceUserId ? 'Re-enroll fingerprint' : 'Enroll fingerprint'}
          </button>
          {showSkip && (
            <button className="btn btn-ghost btn-sm" onClick={() => onDone()}>Skip for now</button>
          )}
        </div>
      )}

      {status === 'writing' && <p className="page-sub">Enrolling…</p>}

      {status === 'polling' && (
        <div className="form-actions">
          <p className="page-sub">Waiting for scan on device…</p>
          <button className="btn btn-ghost btn-sm" onClick={cancelPolling}>Cancel</button>
        </div>
      )}

      {status === 'enrolled' && (
        <div className="form-actions">
          <p>✓ Fingerprint added</p>
          <button className="btn btn-ghost btn-sm" onClick={startEnroll}>Re-enroll fingerprint</button>
          {showSkip && <button className="btn btn-sm" onClick={() => onDone()}>Continue</button>}
        </div>
      )}

      {status === 'timed-out' && (
        <div className="form-actions">
          <p className="error">No scan detected</p>
          <button className="btn btn-sm" onClick={startEnroll}>Try again</button>
          {showSkip && (
            <button className="btn btn-ghost btn-sm" onClick={() => onDone()}>Skip for now</button>
          )}
        </div>
      )}
    </div>
  );
}
