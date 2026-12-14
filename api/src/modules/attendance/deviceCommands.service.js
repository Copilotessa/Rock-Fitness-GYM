import { db } from '../../db/connection.js';
import { AppError } from '../../shared/errors.js';
import { getSettings } from '../settings/settings.service.js';

const BRIDGE_STALE_MS = 60_000;
const MAX_DEVICE_USER_ID = 3000;

async function isBridgeFresh() {
  const settings = await getSettings();
  if (!settings.lastBridgeSeenAt) return false;
  return Date.now() - new Date(settings.lastBridgeSeenAt).getTime() <= BRIDGE_STALE_MS;
}

async function nextDeviceUserId() {
  const rows = await db('members').whereNotNull('device_user_id').select('device_user_id');
  const used = new Set(rows.map((r) => Number(r.device_user_id)));
  for (let uid = 1; uid <= MAX_DEVICE_USER_ID; uid += 1) {
    if (!used.has(uid)) return String(uid);
  }
  throw new AppError(409, 'NO_FREE_SLOTS', 'All device user id slots are in use');
}

export async function queueEnrollCommand(memberId) {
  const member = await db('members').where({ id: memberId }).first();
  if (!member) throw new AppError(404, 'NOT_FOUND', 'Member not found');
  if (!(await isBridgeFresh())) {
    throw new AppError(400, 'BRIDGE_OFFLINE', 'Fingerprint bridge is not connected');
  }
  const deviceUserId = member.device_user_id || await nextDeviceUserId();
  const [commandId] = await db('device_commands').insert({
    type: 'enroll',
    member_id: memberId,
    device_user_id: deviceUserId,
    status: 'pending',
  });
  return { commandId, deviceUserId };
}

export async function getPendingCommands() {
  return db('device_commands').where({ status: 'pending' }).select();
}

export async function getCommandById(id) {
  const command = await db('device_commands').where({ id }).first();
  if (!command) throw new AppError(404, 'NOT_FOUND', 'Command not found');
  return command;
}

/**
 * Applies a bridge-reported command result. Uses a conditional UPDATE (status: 'pending' ->
 * final) so a retried/duplicate report for the same command can't double-apply: only the first
 * call actually transitions the row, and a second call gets a 409 instead of silently re-running
 * the member update. See registration.service.js's claimPending for the same pattern.
 */
export async function applyCommandResult(id, { status, errorMessage = null }) {
  if (status !== 'done' && status !== 'failed') {
    throw new AppError(400, 'INVALID_STATUS', 'status must be "done" or "failed"');
  }
  await db.transaction(async (trx) => {
    const affected = await trx('device_commands')
      .where({ id, status: 'pending' })
      .update({ status, error_message: errorMessage, completed_at: new Date() });
    if (affected === 0) {
      const row = await trx('device_commands').where({ id }).first();
      if (!row) throw new AppError(404, 'NOT_FOUND', 'Command not found');
      throw new AppError(409, 'ALREADY_APPLIED', 'This command result was already applied');
    }
    if (status === 'done') {
      const command = await trx('device_commands').where({ id }).first();
      if (command.member_id) {
        await trx('members').where({ id: command.member_id }).update({ device_user_id: command.device_user_id });
      }
    }
  });
}
