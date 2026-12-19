import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import EnrollFingerprintStep from './EnrollFingerprintStep.jsx';

const h = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock('../api/client.js', () => ({ api: h.api }));

beforeEach(() => {
  h.api.mockReset();
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('EnrollFingerprintStep', () => {
  it('shows a bridge-offline error immediately without polling', async () => {
    const err = new Error('Fingerprint bridge is not connected');
    err.code = 'BRIDGE_OFFLINE';
    h.api.mockRejectedValueOnce(err);

    render(<EnrollFingerprintStep memberId={1} deviceUserId={null} />);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Enroll fingerprint' }));
    });

    expect(screen.getByText(/fingerprint bridge isn't connected/i)).toBeTruthy();
    expect(h.api).toHaveBeenCalledTimes(1);

    // Advancing time should not trigger any poll request.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10000);
    });
    expect(h.api).toHaveBeenCalledTimes(1);
  });

  it('queues the command, polls until done, and tells staff to scan at the device', async () => {
    h.api.mockResolvedValueOnce({ commandId: 42, deviceUserId: '7' });
    h.api.mockResolvedValueOnce({ command: { status: 'pending' } });
    h.api.mockResolvedValueOnce({ command: { status: 'done', device_user_id: '7' } });

    render(<EnrollFingerprintStep memberId={1} deviceUserId={null} />);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Enroll fingerprint' }));
    });

    expect(h.api).toHaveBeenCalledWith('/members/1/enroll-fingerprint', { method: 'POST' });
    expect(screen.getByText(/press the SAME finger/i)).toBeTruthy();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2500);
    });
    expect(h.api).toHaveBeenCalledWith('/device-commands/42');

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2500);
    });

    expect(screen.getByText(/fingerprint enrolled for device slot #7/i)).toBeTruthy();
  });

  it('shows the error message when the command fails', async () => {
    h.api.mockResolvedValueOnce({ commandId: 42, deviceUserId: '7' });
    h.api.mockResolvedValueOnce({ command: { status: 'failed', error_message: 'Device write failed' } });

    render(<EnrollFingerprintStep memberId={1} deviceUserId={null} />);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Enroll fingerprint' }));
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2500);
    });

    expect(screen.getByText('Device write failed')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });

  it('shows a timeout error if the bridge never reports status', async () => {
    h.api.mockResolvedValueOnce({ commandId: 42, deviceUserId: '7' });
    h.api.mockResolvedValue({ command: { status: 'pending' } });

    render(<EnrollFingerprintStep memberId={1} deviceUserId={null} />);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Enroll fingerprint' }));
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(80000);
    });

    expect(screen.getByText(/did not respond in time/i)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });

  it('shows already-enrolled state instead of a blank enroll button when deviceUserId is set', () => {
    render(<EnrollFingerprintStep memberId={1} deviceUserId="7" />);

    expect(screen.getByText(/fingerprint enrolled for device slot #7/i)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Re-enroll fingerprint' })).toBeTruthy();
    expect(h.api).not.toHaveBeenCalled();
  });
});
