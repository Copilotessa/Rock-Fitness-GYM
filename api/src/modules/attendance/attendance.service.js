import { db } from '../../db/connection.js';

export async function syncAttendance(records) {
  for (const record of records) {
    const deviceUserId = Number(record.deviceUserId);
    if (Number.isNaN(deviceUserId)) {
      console.error('attendance sync: skipping record with invalid deviceUserId:', record.deviceUserId);
      continue;
    }

    const member = await db('members')
      .where({ device_user_id: record.deviceUserId })
      .first();

    const row = {
      member_id: member ? member.id : null,
      device_user_id: deviceUserId,
      checked_in_at: new Date(record.recordTime),
      member_status_at_checkin: member ? (['active', 'grace'].includes(member.status) ? 'active' : 'inactive') : 'unknown',
    };

    const exists = await db('attendance')
      .where({ device_user_id: row.device_user_id, checked_in_at: row.checked_in_at })
      .first();
    if (exists) continue;

    await db('attendance').insert(row);
  }
}

export async function todaysCheckins() {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  return db('attendance')
    .where('checked_in_at', '>=', start)
    .count('* as count')
    .first();
}

export async function unmatchedCheckinsToday() {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  return db('attendance')
    .where('checked_in_at', '>=', start)
    .whereNull('member_id')
    .count('* as count')
    .first();
}

export async function listMemberAttendance(memberId) {
  return db('attendance')
    .where({ member_id: memberId })
    .orderBy('checked_in_at', 'desc');
}
