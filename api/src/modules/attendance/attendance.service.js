import { db } from '../../db/connection.js';
import { AppError } from '../../shared/errors.js';
import * as deviceClient from './device.client.js';

export async function syncAttendance({ host, port }) {
  let records;
  try {
    records = await deviceClient.fetchAttendances(host, port);
  } catch (err) {
    console.error('attendance poll failed:', err.message);
    return;
  }

  for (const record of records) {
    const deviceUserId = Number(record.deviceUserId);
    if (Number.isNaN(deviceUserId)) {
      console.error('attendance poll: skipping record with invalid deviceUserId:', record.deviceUserId);
      continue;
    }

    const member = await db('members')
      .where({ device_user_id: record.deviceUserId })
      .first();

    const row = {
      member_id: member ? member.id : null,
      device_user_id: deviceUserId,
      checked_in_at: record.recordTime,
      member_status_at_checkin: member ? (['active', 'grace'].includes(member.status) ? 'active' : 'inactive') : 'unknown',
    };

    const exists = await db('attendance')
      .where({ device_user_id: row.device_user_id, checked_in_at: row.checked_in_at })
      .first();
    if (exists) continue;

    await db('attendance').insert(row);
  }
}

export async function nextDeviceUid({ host, port }) {
  const users = await deviceClient.fetchUsers(host, port);
  const used = new Set(users.map((u) => Number(u.uid)));
  let uid = 1;
  while (used.has(uid)) uid += 1;
  return uid;
}

export async function enrollFingerprint(memberId, { host, port }) {
  if (!host) throw new AppError(400, 'DEVICE_NOT_CONFIGURED', 'Fingerprint device not configured');

  const member = await db('members').where({ id: memberId }).first();
  if (!member) throw new AppError(404, 'NOT_FOUND', 'Member not found');

  const uid = member.device_user_id ? Number(member.device_user_id) : await nextDeviceUid({ host, port });
  const userId = String(uid);

  await deviceClient.writeUser(host, port, { uid, name: member.name, userId });

  if (!member.device_user_id) {
    await db('members').where({ id: memberId }).update({ device_user_id: userId });
  }

  await deviceClient.startEnroll(host, port, uid);

  return { deviceUserId: userId };
}

export async function checkFingerprintEnrolled(memberId, { host, port }) {
  if (!host) throw new AppError(400, 'DEVICE_NOT_CONFIGURED', 'Fingerprint device not configured');

  const member = await db('members').where({ id: memberId }).first();
  if (!member) throw new AppError(404, 'NOT_FOUND', 'Member not found');

  if (!member.device_user_id) return { enrolled: false };

  const enrolled = await deviceClient.getUserTemplateExists(host, port, Number(member.device_user_id));
  return { enrolled };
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
