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

const { fetchUsers, fetchAttendances, writeUser, enrollFingerprint } = await import('../src/zkDevice.js');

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

describe('enrollFingerprint', () => {
  const CMD_USER_WRQ = 8;
  const CMD_STARTENROLL = 61;
  const CMD_CANCELCAPTURE = 62;
  const CMD_GET_FREE_SIZES = 50;

  function freeSizesBuffer(fingerCount) {
    const buf = Buffer.alloc(100);
    buf.writeUInt32LE(fingerCount, 32);
    return buf;
  }

  function ackOkBuffer() {
    const buf = Buffer.alloc(4);
    buf.writeUInt16LE(2000, 0);
    return buf;
  }

  it('resolves once the finger-template count increases after triggering capture', async () => {
    let fingerCount = 1;
    mockZk.executeCmd.mockImplementation(async (cmd) => {
      if (cmd === CMD_USER_WRQ) return ackOkBuffer();
      if (cmd === CMD_GET_FREE_SIZES) return freeSizesBuffer(fingerCount);
      if (cmd === CMD_STARTENROLL) {
        fingerCount = 2; // simulate the scan completing after the trigger
        return Buffer.alloc(4);
      }
      if (cmd === CMD_CANCELCAPTURE) return Buffer.alloc(4);
      throw new Error(`unexpected cmd ${cmd}`);
    });

    await enrollFingerprint('192.168.1.201', 4370, {
      uid: 5,
      name: 'Member 10',
      userId: '5',
      timeoutMs: 200,
      pollMs: 10,
    });

    expect(mockZk.executeCmd).toHaveBeenCalledWith(CMD_STARTENROLL, expect.any(Buffer));
    expect(mockZk.executeCmd).toHaveBeenCalledWith(CMD_CANCELCAPTURE, '');
    expect(mockZk.disconnect).toHaveBeenCalled();
  });

  it('throws a timeout error if the finger count never increases', async () => {
    mockZk.executeCmd.mockImplementation(async (cmd) => {
      if (cmd === CMD_USER_WRQ) return ackOkBuffer();
      if (cmd === CMD_GET_FREE_SIZES) return freeSizesBuffer(1);
      if (cmd === CMD_STARTENROLL) return Buffer.alloc(4);
      if (cmd === CMD_CANCELCAPTURE) return Buffer.alloc(4);
      throw new Error(`unexpected cmd ${cmd}`);
    });

    await expect(
      enrollFingerprint('192.168.1.201', 4370, {
        uid: 5,
        name: 'Member 10',
        userId: '5',
        timeoutMs: 30,
        pollMs: 10,
      }),
    ).rejects.toThrow(/Timed out waiting for fingerprint scan/);
    expect(mockZk.executeCmd).toHaveBeenCalledWith(CMD_CANCELCAPTURE, '');
  });

  it('throws when the device rejects the user write, without triggering capture', async () => {
    mockZk.executeCmd.mockImplementation(async (cmd) => {
      if (cmd === CMD_USER_WRQ) return Buffer.from([0, 0, 0, 0]);
      throw new Error(`unexpected cmd ${cmd}`);
    });

    await expect(
      enrollFingerprint('192.168.1.201', 4370, {
        uid: 5,
        name: 'Member 10',
        userId: '5',
        timeoutMs: 30,
        pollMs: 10,
      }),
    ).rejects.toThrow(/Device rejected user write/);
    expect(mockZk.executeCmd).not.toHaveBeenCalledWith(CMD_STARTENROLL, expect.any(Buffer));
  });
});
