import { describe, it, expect, vi, beforeEach } from 'vitest';
import { db } from '../src/db/connection.js';
import { resetDb, makeMember, makeAttendance } from './helpers.js';

vi.mock('../src/modules/attendance/device.client.js', () => ({
  fetchUsers: vi.fn(),
  fetchAttendances: vi.fn(),
  writeUser: vi.fn(),
  startEnroll: vi.fn(),
  getUserTemplateExists: vi.fn(),
}));

import * as deviceClient from '../src/modules/attendance/device.client.js';
import {
  syncAttendance, enrollFingerprint, nextDeviceUid, checkFingerprintEnrolled,
} from '../src/modules/attendance/attendance.service.js';

beforeEach(async () => {
  await resetDb();
  vi.clearAllMocks();
});

describe('syncAttendance', () => {
  it('matches a record to a member by device_user_id and inserts an attendance row', async () => {
    const memberId = await makeMember({ member: { device_user_id: '7' } });
    deviceClient.fetchAttendances.mockResolvedValue([
      { userSn: 1, deviceUserId: '7', recordTime: new Date('2026-12-01T09:00:00'), ip: '192.168.1.201' },
    ]);

    await syncAttendance({ host: '192.168.1.201', port: 4370 });

    const rows = await db('attendance').select();
    expect(rows).toHaveLength(1);
    expect(rows[0].member_id).toBe(memberId);
    expect(rows[0].device_user_id).toBe(7);
    expect(rows[0].member_status_at_checkin).not.toBe('unknown');
  });

  it('treats a grace-period member as active at checkin, not inactive', async () => {
    const memberId = await makeMember({ member: { device_user_id: '7', status: 'grace' } });
    deviceClient.fetchAttendances.mockResolvedValue([
      { userSn: 1, deviceUserId: '7', recordTime: new Date('2026-12-01T09:00:00'), ip: '192.168.1.201' },
    ]);

    await syncAttendance({ host: '192.168.1.201', port: 4370 });

    const rows = await db('attendance').select();
    expect(rows).toHaveLength(1);
    expect(rows[0].member_id).toBe(memberId);
    expect(rows[0].member_status_at_checkin).toBe('active');
  });

  it('flags a member whose membership has actually expired as inactive at checkin', async () => {
    const memberId = await makeMember({ member: { device_user_id: '7', status: 'expired' } });
    deviceClient.fetchAttendances.mockResolvedValue([
      { userSn: 1, deviceUserId: '7', recordTime: new Date('2026-12-01T09:00:00'), ip: '192.168.1.201' },
    ]);

    await syncAttendance({ host: '192.168.1.201', port: 4370 });

    const rows = await db('attendance').select();
    expect(rows).toHaveLength(1);
    expect(rows[0].member_id).toBe(memberId);
    expect(rows[0].member_status_at_checkin).toBe('inactive');
  });

  it('stores an unmatched record with null member_id and status unknown', async () => {
    deviceClient.fetchAttendances.mockResolvedValue([
      { userSn: 1, deviceUserId: '999', recordTime: new Date('2026-12-01T09:00:00'), ip: '192.168.1.201' },
    ]);

    await syncAttendance({ host: '192.168.1.201', port: 4370 });

    const rows = await db('attendance').select();
    expect(rows).toHaveLength(1);
    expect(rows[0].member_id).toBeNull();
    expect(rows[0].member_status_at_checkin).toBe('unknown');
  });

  it('is idempotent - re-polling the same record does not duplicate it', async () => {
    await makeMember({ member: { device_user_id: '7' } });
    deviceClient.fetchAttendances.mockResolvedValue([
      { userSn: 1, deviceUserId: '7', recordTime: new Date('2026-12-01T09:00:00'), ip: '192.168.1.201' },
    ]);

    await syncAttendance({ host: '192.168.1.201', port: 4370 });
    await syncAttendance({ host: '192.168.1.201', port: 4370 });

    const rows = await db('attendance').select();
    expect(rows).toHaveLength(1);
  });

  it('does not throw when the device is unreachable', async () => {
    deviceClient.fetchAttendances.mockRejectedValue(new Error('connect ETIMEDOUT'));
    await expect(syncAttendance({ host: '192.168.1.201', port: 4370 })).resolves.not.toThrow();
    const rows = await db('attendance').select();
    expect(rows).toHaveLength(0);
  });
});

describe('nextDeviceUid', () => {
  it('returns 1 when the device has no users', async () => {
    deviceClient.fetchUsers.mockResolvedValue([]);
    const uid = await nextDeviceUid({ host: '192.168.1.201', port: 4370 });
    expect(uid).toBe(1);
  });

  it('returns the lowest free uid, skipping used ones', async () => {
    deviceClient.fetchUsers.mockResolvedValue([{ uid: 1 }, { uid: 2 }]);
    const uid = await nextDeviceUid({ host: '192.168.1.201', port: 4370 });
    expect(uid).toBe(3);
  });
});

describe('enrollFingerprint', () => {
  it('allocates a uid, writes it to the device, and stores device_user_id on the member', async () => {
    const memberId = await makeMember({ member: { name: 'Ali', device_user_id: null } });
    deviceClient.fetchUsers.mockResolvedValue([]);
    deviceClient.writeUser.mockResolvedValue();

    const result = await enrollFingerprint(memberId, { host: '192.168.1.201', port: 4370 });

    expect(result.deviceUserId).toBe('1');
    expect(deviceClient.writeUser).toHaveBeenCalledWith('192.168.1.201', 4370, {
      uid: 1,
      name: 'Ali',
      userId: '1',
    });
    expect(deviceClient.startEnroll).toHaveBeenCalledWith('192.168.1.201', 4370, 1);
    const member = await db('members').where({ id: memberId }).first();
    expect(member.device_user_id).toBe('1');
  });

  it('re-enrollment reuses the existing device_user_id and re-writes the device', async () => {
    const memberId = await makeMember({ member: { name: 'Ali', device_user_id: '5' } });
    deviceClient.writeUser.mockResolvedValue();

    const result = await enrollFingerprint(memberId, { host: '192.168.1.201', port: 4370 });

    expect(result.deviceUserId).toBe('5');
    expect(deviceClient.writeUser).toHaveBeenCalledWith('192.168.1.201', 4370, {
      uid: 5,
      name: 'Ali',
      userId: '5',
    });
    expect(deviceClient.startEnroll).toHaveBeenCalledWith('192.168.1.201', 4370, 5);
    expect(deviceClient.fetchUsers).not.toHaveBeenCalled();
  });

  it('throws a clear error when the device is unreachable', async () => {
    const memberId = await makeMember({ member: { device_user_id: null } });
    deviceClient.fetchUsers.mockResolvedValue([]);
    deviceClient.writeUser.mockRejectedValue(new Error('connect ETIMEDOUT'));

    await expect(enrollFingerprint(memberId, { host: '192.168.1.201', port: 4370 })).rejects.toThrow();
  });

  it('throws a clear "device not configured" error instead of attempting a connection when host is empty', async () => {
    const memberId = await makeMember({ member: { device_user_id: null } });

    await expect(enrollFingerprint(memberId, { host: '', port: 4370 })).rejects.toMatchObject({
      code: 'DEVICE_NOT_CONFIGURED',
    });
    expect(deviceClient.writeUser).not.toHaveBeenCalled();
  });
});

describe('syncAttendance malformed data handling', () => {
  it('skips a record with an unparseable deviceUserId rather than crashing the whole poll', async () => {
    deviceClient.fetchAttendances.mockResolvedValue([
      { userSn: 1, deviceUserId: 'not-a-number', recordTime: new Date('2026-12-01T09:00:00'), ip: '192.168.1.201' },
      { userSn: 2, deviceUserId: '7', recordTime: new Date('2026-12-01T09:05:00'), ip: '192.168.1.201' },
    ]);
    await makeMember({ member: { device_user_id: '7' } });

    await expect(syncAttendance({ host: '192.168.1.201', port: 4370 })).resolves.not.toThrow();

    const rows = await db('attendance').select();
    expect(rows).toHaveLength(1);
    expect(rows[0].device_user_id).toBe(7);
  });
});

describe('member deleted after attendance history exists', () => {
  it('keeps the attendance row with a null member_id when the member is deleted', async () => {
    const memberId = await makeMember({ member: { device_user_id: '7' } });
    await makeAttendance({ member_id: memberId, device_user_id: 7 });

    await db('memberships').where({ member_id: memberId }).del();
    await db('members').where({ id: memberId }).del();

    const rows = await db('attendance').select();
    expect(rows).toHaveLength(1);
    expect(rows[0].member_id).toBeNull();
  });
});

describe('checkFingerprintEnrolled', () => {
  it('returns enrolled: true when the device reports a template exists', async () => {
    const memberId = await makeMember({ member: { device_user_id: '5' } });
    deviceClient.getUserTemplateExists.mockResolvedValue(true);

    const result = await checkFingerprintEnrolled(memberId, { host: '192.168.1.201', port: 4370 });

    expect(result).toEqual({ enrolled: true });
    expect(deviceClient.getUserTemplateExists).toHaveBeenCalledWith('192.168.1.201', 4370, 5);
  });

  it('returns enrolled: false when the device reports no template', async () => {
    const memberId = await makeMember({ member: { device_user_id: '5' } });
    deviceClient.getUserTemplateExists.mockResolvedValue(false);

    const result = await checkFingerprintEnrolled(memberId, { host: '192.168.1.201', port: 4370 });

    expect(result).toEqual({ enrolled: false });
  });

  it('returns enrolled: false without contacting the device when there is no device_user_id yet', async () => {
    const memberId = await makeMember({ member: { device_user_id: null } });

    const result = await checkFingerprintEnrolled(memberId, { host: '192.168.1.201', port: 4370 });

    expect(result).toEqual({ enrolled: false });
    expect(deviceClient.getUserTemplateExists).not.toHaveBeenCalled();
  });

  it('throws a clear "device not configured" error instead of attempting a connection when host is empty', async () => {
    const memberId = await makeMember({ member: { device_user_id: '5' } });

    await expect(checkFingerprintEnrolled(memberId, { host: '', port: 4370 })).rejects.toMatchObject({
      code: 'DEVICE_NOT_CONFIGURED',
    });
    expect(deviceClient.getUserTemplateExists).not.toHaveBeenCalled();
  });

  it('404s for a nonexistent member', async () => {
    await expect(checkFingerprintEnrolled(999999, { host: '192.168.1.201', port: 4370 })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });
});
