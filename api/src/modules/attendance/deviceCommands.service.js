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

/**
 * Picks the lowest free device_user_id, locking every members row FOR UPDATE first so two
 * concurrent callers can't both compute the same free uid (TOCTOU — see lockMember/forUpdate in
 * members/lifecycle.service.js for the same locking idiom). We lock the whole table rather than
 * only `whereNotNull('device_user_id')` rows: in the common case where few/no members have a
 * device_user_id yet, that filtered query matches zero rows, so FOR UPDATE would lock nothing and
 * two concurrent transactions would sail through without ever contending. Locking every row (the
 * caller's own member row is always one of them, since queueEnrollCommand already looked it up in
 * this same transaction) guarantees the two transactions' lock sets always overlap, so the second
 * one blocks until the first commits and sees its freshly-assigned uid.
 *
 * A uid is also "used" while it sits on a pending (not yet applied) device_commands row: that id
 * is already queued to be written to the physical device and onto a member, even though
 * members.device_user_id itself isn't updated until applyCommandResult runs. Without this, two
 * enroll commands queued back-to-back for different members — even strictly sequentially, lock or
 * no lock — would both get uid 1, since neither touches the members table until the bridge reports
 * success. This plain (non-locking) read is safe to run after the FOR UPDATE above: that lock
 * already serializes concurrent callers, so by the time a blocked transaction is unblocked and
 * reaches this read, it sees the other transaction's just-committed device_commands row.
 */
async function usedDeviceUserIds(trx) {
  const memberRows = await trx('members').select('device_user_id').forUpdate();
  // Also a locking read (not a plain select): under REPEATABLE READ, a transaction's plain reads
  // are pinned to the snapshot taken at its *first* consistent read (the member lookup in
  // queueEnrollCommand, before this function even runs) — only a locking read (FOR UPDATE / LOCK
  // IN SHARE MODE) is guaranteed to see rows another transaction committed while we were blocked
  // above. Without `.forUpdate()` here, a transaction unblocked by the members-table lock would
  // still read a stale, pre-unblock view of device_commands and miss the uid the other
  // transaction just queued.
  const pendingRows = await trx('device_commands').where({ status: 'pending' }).select('device_user_id').forUpdate();
  return new Set(
    [...memberRows, ...pendingRows]
      .filter((r) => r.device_user_id != null)
      .map((r) => Number(r.device_user_id)),
  );
}

function lowestFreeUid(used) {
  for (let uid = 1; uid <= MAX_DEVICE_USER_ID; uid += 1) {
    if (!used.has(uid)) return String(uid);
  }
  throw new AppError(409, 'NO_FREE_SLOTS', 'All device user id slots are in use');
}

export async function queueEnrollCommand(memberId) {
  return db.transaction(async (trx) => {
    const member = await trx('members').where({ id: memberId }).first();
    if (!member) throw new AppError(404, 'NOT_FOUND', 'Member not found');
    if (!(await isBridgeFresh())) {
      throw new AppError(400, 'BRIDGE_OFFLINE', 'Fingerprint bridge is not connected');
    }
    const used = await usedDeviceUserIds(trx);
    let deviceUserId = member.device_user_id;
    if (!deviceUserId) {
      // A previous attempt for this member (e.g. one that failed) never got to write
      // members.device_user_id, so retry the same slot it was assigned rather than handing
      // out a new one — as long as nobody else has since taken it.
      const lastCommand = await trx('device_commands')
        .where({ member_id: memberId })
        .orderBy('id', 'desc')
        .first();
      const previousUid = lastCommand ? Number(lastCommand.device_user_id) : null;
      deviceUserId = (previousUid && !used.has(previousUid)) ? String(previousUid) : lowestFreeUid(used);
    }
    const [commandId] = await trx('device_commands').insert({
      type: 'enroll',
      member_id: memberId,
      device_user_id: deviceUserId,
      status: 'pending',
    });
    return { commandId, deviceUserId };
  });
}

// Queues a device-side removal of a member's fingerprint/uid record. Unlike
// enrolling, this doesn't require the bridge to be currently online - it's a
// fire-and-forget cleanup the bridge will pick up whenever it next polls.
// No-op when the member has no device_user_id (nothing to remove).
export async function queueDeleteCommand(memberId) {
  return db.transaction(async (trx) => {
    const member = await trx('members').where({ id: memberId }).first();
    if (!member) throw new AppError(404, 'NOT_FOUND', 'Member not found');
    if (!member.device_user_id) return null;
    const [commandId] = await trx('device_commands').insert({
      type: 'delete',
      member_id: memberId,
      device_user_id: member.device_user_id,
      status: 'pending',
    });
    return { commandId, deviceUserId: member.device_user_id };
  });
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
        if (command.type === 'delete') {
          // Only clear the slot if it still points at the uid we just deleted -
          // the member may have already been re-enrolled onto a different uid.
          await trx('members')
            .where({ id: command.member_id, device_user_id: command.device_user_id })
            .update({ device_user_id: null });
        } else {
          await trx('members').where({ id: command.member_id }).update({ device_user_id: command.device_user_id });
        }
      }
    }
  });
}
