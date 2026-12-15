import { describe, it, expect, vi, beforeEach } from 'vitest';

const zkDevice = {
  enrollFingerprint: vi.fn(),
};
const cloudClient = { getPendingCommands: vi.fn(), postCommandResult: vi.fn() };

vi.mock('../src/zkDevice.js', () => zkDevice);
vi.mock('../src/cloudClient.js', () => cloudClient);
vi.mock('../src/config.js', () => ({
  config: {
    k50Host: '192.168.1.201',
    k50Port: 4370,
    commandPollMs: 7000,
    enrollScanTimeoutMs: 60000,
    enrollScanPollMs: 2000,
  },
}));

const { runCommandCycle } = await import('../src/commandLoop.js');

beforeEach(() => {
  vi.clearAllMocks();
});

describe('runCommandCycle', () => {
  it('enrolls the fingerprint on the device and reports success', async () => {
    cloudClient.getPendingCommands.mockResolvedValue([{ id: 1, type: 'enroll', device_user_id: '5', member_id: 10 }]);
    zkDevice.enrollFingerprint.mockResolvedValue(undefined);

    await runCommandCycle();

    expect(zkDevice.enrollFingerprint).toHaveBeenCalledWith(
      '192.168.1.201',
      4370,
      expect.objectContaining({ uid: 5, userId: '5', timeoutMs: 60000, pollMs: 2000 }),
    );
    expect(cloudClient.postCommandResult).toHaveBeenCalledWith(1, { status: 'done' });
  });

  it('reports failed if enrollment throws', async () => {
    cloudClient.getPendingCommands.mockResolvedValue([{ id: 3, type: 'enroll', device_user_id: '5', member_id: 10 }]);
    zkDevice.enrollFingerprint.mockRejectedValue(new Error('device unreachable'));

    await runCommandCycle();

    expect(cloudClient.postCommandResult).toHaveBeenCalledWith(3, { status: 'failed', errorMessage: 'device unreachable' });
  });

  it('does not throw if reporting the failure result itself fails', async () => {
    cloudClient.getPendingCommands.mockResolvedValue([{ id: 4, type: 'enroll', device_user_id: '5', member_id: 10 }]);
    zkDevice.enrollFingerprint.mockRejectedValue(new Error('device unreachable'));
    cloudClient.postCommandResult.mockRejectedValue(new Error('409 ALREADY_APPLIED'));

    await expect(runCommandCycle()).resolves.toBeUndefined();
  });

  it('ignores command types it does not know about', async () => {
    cloudClient.getPendingCommands.mockResolvedValue([{ id: 6, type: 'something-else', device_user_id: '5', member_id: 10 }]);

    await runCommandCycle();

    expect(zkDevice.enrollFingerprint).not.toHaveBeenCalled();
    expect(cloudClient.postCommandResult).not.toHaveBeenCalled();
  });

  it('does nothing when there are no pending commands', async () => {
    cloudClient.getPendingCommands.mockResolvedValue([]);
    await runCommandCycle();
    expect(zkDevice.enrollFingerprint).not.toHaveBeenCalled();
  });

  it('logs and returns without throwing if fetching pending commands fails', async () => {
    cloudClient.getPendingCommands.mockRejectedValue(new Error('cloud unreachable'));
    await expect(runCommandCycle()).resolves.toBeUndefined();
    expect(zkDevice.enrollFingerprint).not.toHaveBeenCalled();
  });

  it('ignores an overlapping call while a cycle is still in flight', async () => {
    cloudClient.getPendingCommands.mockResolvedValue([{ id: 1, type: 'enroll', device_user_id: '5', member_id: 10 }]);
    let resolveEnroll;
    zkDevice.enrollFingerprint.mockReturnValue(new Promise((resolve) => { resolveEnroll = resolve; }));

    const firstCycle = runCommandCycle();
    await runCommandCycle(); // should no-op while the first cycle is still running

    expect(cloudClient.getPendingCommands).toHaveBeenCalledTimes(1);
    expect(zkDevice.enrollFingerprint).toHaveBeenCalledTimes(1);

    resolveEnroll(undefined);
    await firstCycle;
  });
});
