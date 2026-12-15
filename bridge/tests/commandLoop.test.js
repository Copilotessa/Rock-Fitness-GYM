import { describe, it, expect, vi, beforeEach } from 'vitest';

const zkDevice = {
  writeUser: vi.fn(),
};
const cloudClient = { getPendingCommands: vi.fn(), postCommandResult: vi.fn() };

vi.mock('../src/zkDevice.js', () => zkDevice);
vi.mock('../src/cloudClient.js', () => cloudClient);
vi.mock('../src/config.js', () => ({
  config: { k50Host: '192.168.1.201', k50Port: 4370, commandPollMs: 7000 },
}));

const { runCommandCycle } = await import('../src/commandLoop.js');

beforeEach(() => {
  vi.clearAllMocks();
});

describe('runCommandCycle', () => {
  it('writes the user to the device and reports success', async () => {
    cloudClient.getPendingCommands.mockResolvedValue([{ id: 1, type: 'enroll', device_user_id: '5', member_id: 10 }]);
    zkDevice.writeUser.mockResolvedValue(undefined);

    await runCommandCycle();

    expect(zkDevice.writeUser).toHaveBeenCalledWith(
      '192.168.1.201',
      4370,
      expect.objectContaining({ uid: 5, userId: '5' }),
    );
    expect(cloudClient.postCommandResult).toHaveBeenCalledWith(1, { status: 'done' });
  });

  it('reports failed if the device write throws', async () => {
    cloudClient.getPendingCommands.mockResolvedValue([{ id: 3, type: 'enroll', device_user_id: '5', member_id: 10 }]);
    zkDevice.writeUser.mockRejectedValue(new Error('device unreachable'));

    await runCommandCycle();

    expect(cloudClient.postCommandResult).toHaveBeenCalledWith(3, { status: 'failed', errorMessage: 'device unreachable' });
  });

  it('ignores command types it does not know about', async () => {
    cloudClient.getPendingCommands.mockResolvedValue([{ id: 6, type: 'something-else', device_user_id: '5', member_id: 10 }]);

    await runCommandCycle();

    expect(zkDevice.writeUser).not.toHaveBeenCalled();
    expect(cloudClient.postCommandResult).not.toHaveBeenCalled();
  });

  it('does nothing when there are no pending commands', async () => {
    cloudClient.getPendingCommands.mockResolvedValue([]);
    await runCommandCycle();
    expect(zkDevice.writeUser).not.toHaveBeenCalled();
  });

  it('logs and returns without throwing if fetching pending commands fails', async () => {
    cloudClient.getPendingCommands.mockRejectedValue(new Error('cloud unreachable'));
    await expect(runCommandCycle()).resolves.toBeUndefined();
    expect(zkDevice.writeUser).not.toHaveBeenCalled();
  });
});
