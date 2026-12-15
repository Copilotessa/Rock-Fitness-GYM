import { useEffect, useRef, useState } from 'react';
import { api } from '../api/client.js';

const POLL_INTERVAL_MS = 2500;
// Must exceed the bridge's own command-pickup delay (commandPollMs, ~7s) plus
// its enroll scan window (enrollScanTimeoutMs, 60s) - the bridge blocks for
// the whole scan before reporting 'done'/'failed', so a shorter timeout here
// gives up on a command that is still legitimately in progress.
const POLL_TIMEOUT_MS = 75000;

// The bridge's enroll command does more than reserve a slot: once it picks up the queued
// command it puts the K50 into capture mode and blocks until the member's finger is scanned
// (or it times out), then reports 'done' only after the template was actually captured. So by
// the time this component sees status 'done', enrollment is already complete — the member must
// scan BEFORE 'done' appears, not after.
export default function EnrollFingerprintStep({ memberId, deviceUserId, showSkip = false, onDone }) {
  const [status, setStatus] = useState('idle'); // idle | queuing | polling | done | failed
  const [error, setError] = useState('');
  const [assignedSlot, setAssignedSlot] = useState(deviceUserId ?? null);
  const intervalRef = useRef(null);
  const deadlineRef = useRef(null);
  const commandIdRef = useRef(null);

  function stopPolling() {
    clearInterval(intervalRef.current);
    intervalRef.current = null;
  }

  async function poll() {
    try {
      const { command } = await api(`/device-commands/${commandIdRef.current}`);
      if (command.status === 'done') {
        stopPolling();
        setAssignedSlot(command.device_user_id);
        setStatus('done');
        return;
      }
      if (command.status === 'failed') {
        stopPolling();
        setError(command.error_message || 'Enrollment failed');
        setStatus('failed');
        return;
      }
    } catch (err) {
      console.error('enrollment status check failed:', err.message);
    }
    if (Date.now() >= deadlineRef.current) {
      stopPolling();
      setError('The fingerprint bridge did not respond in time. Check that it is running and try again.');
      setStatus('failed');
    }
  }

  async function startEnroll() {
    setError('');
    setStatus('queuing');
    let result;
    try {
      result = await api(`/members/${memberId}/enroll-fingerprint`, { method: 'POST' });
    } catch (err) {
      if (err.code === 'BRIDGE_OFFLINE') {
        setError("The fingerprint bridge isn't connected. Make sure it's running and try again.");
      } else {
        setError(err.message);
      }
      setStatus('idle');
      return;
    }
    commandIdRef.current = result.commandId;
    setAssignedSlot(result.deviceUserId);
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
          <button className="btn btn-sm" type="button" onClick={startEnroll}>
            {deviceUserId ? 'Re-enroll fingerprint' : 'Enroll fingerprint'}
          </button>
          {showSkip && onDone && (
            <button className="btn btn-ghost btn-sm" type="button" onClick={() => onDone()}>Skip for now</button>
          )}
        </div>
      )}

      {status === 'queuing' && <p className="page-sub">Assigning a device slot…</p>}

      {status === 'polling' && (
        <div className="form-actions">
          <p className="page-sub">Go to the K50 device now. Have the member press the SAME finger on the scanner, lift it, and press again — 3 times total. The device needs all 3 presses to capture a usable fingerprint.</p>
          <button className="btn btn-ghost btn-sm" type="button" onClick={cancelPolling}>Cancel</button>
        </div>
      )}

      {status === 'done' && (
        <div className="form-actions">
          <p>
            Fingerprint enrolled for device slot #{assignedSlot}.
          </p>
          <button className="btn btn-ghost btn-sm" type="button" onClick={startEnroll}>Re-enroll fingerprint</button>
          {onDone && <button className="btn btn-sm" type="button" onClick={() => onDone()}>Continue</button>}
        </div>
      )}

      {status === 'failed' && (
        <div className="form-actions">
          <button className="btn btn-sm" type="button" onClick={startEnroll}>Try again</button>
          {showSkip && onDone && (
            <button className="btn btn-ghost btn-sm" type="button" onClick={() => onDone()}>Skip for now</button>
          )}
        </div>
      )}
    </div>
  );
}
