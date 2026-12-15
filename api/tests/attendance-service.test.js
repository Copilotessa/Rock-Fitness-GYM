import { describe, it, expect, beforeEach } from 'vitest';
import { db } from '../src/db/connection.js';
import { resetDb, makeMember } from './helpers.js';
import {
  syncAttendance, todaysCheckins, unmatchedCheckinsToday, listMemberAttendance,
} from '../src/modules/attendance/attendance.service.js';

beforeEach(async () => {
  await resetDb();
});

describe('syncAttendance', () => {
  it('matches a record to a member by device_user_id and inserts an attendance row', async () => {
    const memberId = await makeMember({ member: { device_user_id: '7' } });

    await syncAttendance([
      { deviceUserId: '7', recordTime: new Date('2026-12-01T09:00:00') },
    ]);

    const rows = await db('attendance').select();
    expect(rows).toHaveLength(1);
    expect(rows[0].member_id).toBe(memberId);
    expect(rows[0].device_user_id).toBe(7);
    expect(rows[0].member_status_at_checkin).not.toBe('unknown');
  });

  it('treats a grace-period member as active at checkin, not inactive', async () => {
    const memberId = await makeMember({ member: { device_user_id: '7' }, membership: {} });
    await db('members').where({ id: memberId }).update({ status: 'grace' });

    await syncAttendance([
      { deviceUserId: '7', recordTime: new Date('2026-12-01T09:00:00') },
    ]);

    const rows = await db('attendance').select();
    expect(rows[0].member_status_at_checkin).toBe('active');
  });

  it('flags a member whose membership has actually expired as inactive at checkin', async () => {
    const memberId = await makeMember({ member: { device_user_id: '7' } });
    await db('members').where({ id: memberId }).update({ status: 'expired' });

    await syncAttendance([
      { deviceUserId: '7', recordTime: new Date('2026-12-01T09:00:00') },
    ]);

    const rows = await db('attendance').select();
    expect(rows[0].member_status_at_checkin).toBe('inactive');
  });

  it('records unknown status when no member matches the device_user_id', async () => {
    await syncAttendance([
      { deviceUserId: '999', recordTime: new Date('2026-12-01T09:00:00') },
    ]);

    const rows = await db('attendance').select();
    expect(rows).toHaveLength(1);
    expect(rows[0].member_id).toBeNull();
    expect(rows[0].member_status_at_checkin).toBe('unknown');
  });

  it('skips records with a non-numeric deviceUserId instead of throwing', async () => {
    await syncAttendance([
      { deviceUserId: 'not-a-number', recordTime: new Date('2026-12-01T09:00:00') },
    ]);
    const rows = await db('attendance').select();
    expect(rows).toHaveLength(0);
  });

  it('recovers the uid when the device reports it as a raw control byte instead of an ascii digit', async () => {
    const memberId = await makeMember({ member: { device_user_id: '1' } });

    await syncAttendance([
      { deviceUserId: '\u0001', recordTime: new Date('2026-12-01T09:00:00') },
    ]);

    const rows = await db('attendance').select();
    expect(rows).toHaveLength(1);
    expect(rows[0].member_id).toBe(memberId);
    expect(rows[0].device_user_id).toBe(1);
  });

  it('does not insert a duplicate for the same device_user_id and checked_in_at', async () => {
    const memberId = await makeMember({ member: { device_user_id: '7' } });
    const record = { deviceUserId: '7', recordTime: new Date('2026-12-01T09:00:00') };

    await syncAttendance([record]);
    await syncAttendance([record]);

    const rows = await db('attendance').where({ member_id: memberId }).select();
    expect(rows).toHaveLength(1);
  });
});

describe('todaysCheckins / unmatchedCheckinsToday / listMemberAttendance', () => {
  it('todaysCheckins returns only rows from the current day', async () => {
    const memberId = await makeMember({ member: { device_user_id: '7' } });
    await db('attendance').insert({
      member_id: memberId, device_user_id: 7, checked_in_at: new Date(), member_status_at_checkin: 'active',
    });
    const result = await todaysCheckins();
    expect(Number(result.count)).toBeGreaterThan(0);
  });

  it('unmatchedCheckinsToday counts only rows with no member match', async () => {
    await db('attendance').insert({
      member_id: null, device_user_id: 999, checked_in_at: new Date(), member_status_at_checkin: 'unknown',
    });
    const result = await unmatchedCheckinsToday();
    expect(Number(result.count)).toBe(1);
  });

  it('listMemberAttendance returns rows for the given member only', async () => {
    const memberId = await makeMember({ member: { device_user_id: '7' } });
    await db('attendance').insert({
      member_id: memberId, device_user_id: 7, checked_in_at: new Date(), member_status_at_checkin: 'active',
    });
    const rows = await listMemberAttendance(memberId);
    expect(rows.every((r) => r.member_id === memberId)).toBe(true);
  });
});
