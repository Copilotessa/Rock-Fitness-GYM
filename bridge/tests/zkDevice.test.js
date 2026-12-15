import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockZk = {
  createSocket: vi.fn(),
  disconnect: vi.fn(),
  getUsers: vi.fn(),
  getAttendances: vi.fn(),
  executeCmd: vi.fn(),
};

vi.mock('node-zklib', () => ({
  default: vi.fn(() => mockZk),
}));

const { fetchUsers, fetchAttendances, writeUser } = await import('../src/zkDevice.js');

beforeEach(() => {
  vi.clearAllMocks();
});

describe('fetchUsers', () => {
  it('connects, fetches users, and disconnects', async () => {
    mockZk.getUsers.mockResolvedValue({ data: [{ uid: 1, userId: '1', name: 'Test' }] });
    const users = await fetchUsers('192.168.1.201', 4370);
    expect(users).toEqual([{ uid: 1, userId: '1', name: 'Test' }]);
    expect(mockZk.disconnect).toHaveBeenCalled();
  });

  it('disconnects even if the fetch throws', async () => {
    mockZk.getUsers.mockRejectedValue(new Error('device unreachable'));
    await expect(fetchUsers('192.168.1.201', 4370)).rejects.toThrow('device unreachable');
    expect(mockZk.disconnect).toHaveBeenCalled();
  });
});

describe('fetchAttendances', () => {
  it('connects, fetches attendance logs, and disconnects', async () => {
    mockZk.getAttendances.mockResolvedValue({ data: [{ deviceUserId: '7', recordTime: '2026-12-01T09:00:00' }] });
    const records = await fetchAttendances('192.168.1.201', 4370);
    expect(records).toEqual([{ deviceUserId: '7', recordTime: '2026-12-01T09:00:00' }]);
  });
});

describe('writeUser', () => {
  it('writes the user record to the device', async () => {
    // CMD_ACK_OK (2000) encoded as a little-endian uint16 in the reply buffer.
    const ackOk = Buffer.alloc(4);
    ackOk.writeUInt16LE(2000, 0);
    mockZk.executeCmd.mockResolvedValue(ackOk);
    await writeUser('192.168.1.201', 4370, { uid: 1, name: 'Test Member', userId: '1' });
    expect(mockZk.executeCmd).toHaveBeenCalled();
  });

  it('throws when the device rejects the write', async () => {
    mockZk.executeCmd.mockResolvedValue(Buffer.from([0, 0, 0, 0]));
    await expect(
      writeUser('192.168.1.201', 4370, { uid: 1, name: 'Test Member', userId: '1' }),
    ).rejects.toThrow(/Device rejected user write/);
  });
});
