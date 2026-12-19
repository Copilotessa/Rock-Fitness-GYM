import { describe, it, expect, beforeEach } from 'vitest';
import { db } from '../src/db/connection.js';
import { resetDb, makeMember } from './helpers.js';
import {
  queueEnrollCommand, queueDeleteCommand, getPendingCommands, getCommandById, applyCommandResult,
} from '../src/modules/attendance/deviceCommands.service.js';

beforeEach(async () => {
  await resetDb();
});

async function markBridgeFresh() {
  await db('settings').insert({ name: 'lastBridgeSeenAt', value: JSON.stringify(new Date().toISOString()) })
    .onConflict('name').merge();
}

describe('queueEnrollCommand', () => {
  it('rejects when the bridge has never checked in', async () => {
    const memberId = await makeMember();
    await expect(queueEnrollCommand(memberId)).rejects.toMatchObject({ code: 'BRIDGE_OFFLINE' });
  });

  it('rejects when the bridge is stale', async () => {
    const memberId = await makeMember();
    await db('settings').insert({ name: 'lastBridgeSeenAt', value: JSON.stringify(new Date(Date.now() - 120_000).toISOString()) });
    await expect(queueEnrollCommand(memberId)).rejects.toMatchObject({ code: 'BRIDGE_OFFLINE' });
  });

  it('assigns the next free device user id and inserts a pending command', async () => {
    await markBridgeFresh();
    const memberId = await makeMember();
    const result = await queueEnrollCommand(memberId);
    expect(result.deviceUserId).toBe('1');
    const row = await db('device_commands').where({ id: result.commandId }).first();
    expect(row.status).toBe('pending');
    expect(row.member_id).toBe(memberId);
    expect(row.device_user_id).toBe('1');
  });

  it('reuses the existing device_user_id if the member already has one', async () => {
    await markBridgeFresh();
    const memberId = await makeMember({ member: { device_user_id: '42' } });
    const result = await queueEnrollCommand(memberId);
    expect(result.deviceUserId).toBe('42');
  });

  it('skips device user ids already taken by other members', async () => {
    await markBridgeFresh();
    await makeMember({ member: { device_user_id: '1' } });
    const memberId = await makeMember();
    const result = await queueEnrollCommand(memberId);
    expect(result.deviceUserId).toBe('2');
  });

  it('throws 404 for an unknown member', async () => {
    await markBridgeFresh();
    await expect(queueEnrollCommand(999999)).rejects.toMatchObject({ status: 404 });
  });

  it('reuses the same device user id on retry after a failed attempt', async () => {
    await markBridgeFresh();
    const memberId = await makeMember();
    const first = await queueEnrollCommand(memberId);
    await applyCommandResult(first.commandId, { status: 'failed', errorMessage: 'scan timeout' });

    const retry = await queueEnrollCommand(memberId);

    expect(retry.deviceUserId).toBe(first.deviceUserId);
  });

  it('falls back to a new device user id if the previous slot was taken by someone else', async () => {
    await markBridgeFresh();
    const memberId = await makeMember();
    const first = await queueEnrollCommand(memberId);
    await applyCommandResult(first.commandId, { status: 'failed', errorMessage: 'scan timeout' });

    // Someone else's enrollment grabs the now-free-looking slot in the meantime.
    const otherMemberId = await makeMember({ member: { device_user_id: first.deviceUserId } });

    const retry = await queueEnrollCommand(memberId);

    expect(retry.deviceUserId).not.toBe(first.deviceUserId);
    expect(otherMemberId).toBeTypeOf('number');
  });

  it('never assigns the same device user id to two members enrolled concurrently', async () => {
    await markBridgeFresh();
    const memberIdA = await makeMember();
    const memberIdB = await makeMember();

    const [resultA, resultB] = await Promise.all([
      queueEnrollCommand(memberIdA),
      queueEnrollCommand(memberIdB),
    ]);

    expect(resultA.deviceUserId).not.toBe(resultB.deviceUserId);
  });
});

describe('getPendingCommands / getCommandById', () => {
  it('lists only pending commands', async () => {
    await markBridgeFresh();
    const memberId = await makeMember();
    const { commandId } = await queueEnrollCommand(memberId);
    await db('device_commands').insert({ type: 'enroll', member_id: memberId, device_user_id: '99', status: 'done' });
    const pending = await getPendingCommands();
    expect(pending.map((c) => c.id)).toEqual([commandId]);
  });

  it('fetches a single command by id', async () => {
    await markBridgeFresh();
    const memberId = await makeMember();
    const { commandId } = await queueEnrollCommand(memberId);
    const command = await getCommandById(commandId);
    expect(command.status).toBe('pending');
  });
});

describe('applyCommandResult', () => {
  it('marks the command done and writes device_user_id onto the member when done', async () => {
    await markBridgeFresh();
    const memberId = await makeMember();
    const { commandId, deviceUserId } = await queueEnrollCommand(memberId);

    await applyCommandResult(commandId, { status: 'done' });

    const command = await db('device_commands').where({ id: commandId }).first();
    expect(command.status).toBe('done');
    expect(command.completed_at).not.toBeNull();
    const member = await db('members').where({ id: memberId }).first();
    expect(member.device_user_id).toBe(deviceUserId);
  });

  it('marks the command failed with an error message and does not touch the member', async () => {
    await markBridgeFresh();
    const memberId = await makeMember();
    const { commandId } = await queueEnrollCommand(memberId);

    await applyCommandResult(commandId, { status: 'failed', errorMessage: 'uid collision on device' });

    const command = await db('device_commands').where({ id: commandId }).first();
    expect(command.status).toBe('failed');
    expect(command.error_message).toBe('uid collision on device');
    const member = await db('members').where({ id: memberId }).first();
    expect(member.device_user_id).toBeNull();
  });

  it('rejects an invalid status value', async () => {
    await markBridgeFresh();
    const memberId = await makeMember();
    const { commandId } = await queueEnrollCommand(memberId);

    await expect(applyCommandResult(commandId, { status: 'bogus' })).rejects.toMatchObject({ code: 'INVALID_STATUS' });

    const command = await db('device_commands').where({ id: commandId }).first();
    expect(command.status).toBe('pending');
  });

  it('rejects a second apply for the same command instead of re-applying it', async () => {
    await markBridgeFresh();
    const memberId = await makeMember();
    const { commandId, deviceUserId } = await queueEnrollCommand(memberId);

    await applyCommandResult(commandId, { status: 'done' });
    await expect(applyCommandResult(commandId, { status: 'failed', errorMessage: 'retry' }))
      .rejects.toMatchObject({ code: 'ALREADY_APPLIED' });

    const command = await db('device_commands').where({ id: commandId }).first();
    expect(command.status).toBe('done');
    expect(command.error_message).toBeNull();
    const member = await db('members').where({ id: memberId }).first();
    expect(member.device_user_id).toBe(deviceUserId);
  });
});

describe('queueDeleteCommand', () => {
  it('inserts a pending delete command for a member with a device_user_id', async () => {
    const memberId = await makeMember({ member: { device_user_id: '7' } });
    const result = await queueDeleteCommand(memberId);
    expect(result.deviceUserId).toBe('7');
    const row = await db('device_commands').where({ id: result.commandId }).first();
    expect(row.type).toBe('delete');
    expect(row.status).toBe('pending');
    expect(row.member_id).toBe(memberId);
    expect(row.device_user_id).toBe('7');
  });

  it('no-ops for a member with no device_user_id', async () => {
    const memberId = await makeMember();
    const result = await queueDeleteCommand(memberId);
    expect(result).toBeNull();
    const rows = await db('device_commands').where({ member_id: memberId });
    expect(rows).toHaveLength(0);
  });

  it('throws 404 for an unknown member', async () => {
    await expect(queueDeleteCommand(999999)).rejects.toMatchObject({ status: 404 });
  });

  it('does not require the bridge to be online', async () => {
    const memberId = await makeMember({ member: { device_user_id: '7' } });
    await expect(queueDeleteCommand(memberId)).resolves.not.toBeNull();
  });
});

describe('applyCommandResult for delete commands', () => {
  it('clears the member device_user_id when a delete command completes', async () => {
    const memberId = await makeMember({ member: { device_user_id: '7' } });
    const { commandId } = await queueDeleteCommand(memberId);

    await applyCommandResult(commandId, { status: 'done' });

    const member = await db('members').where({ id: memberId }).first();
    expect(member.device_user_id).toBeNull();
  });

  it('does not clear device_user_id if the member was re-enrolled onto a different uid first', async () => {
    const memberId = await makeMember({ member: { device_user_id: '7' } });
    const { commandId } = await queueDeleteCommand(memberId);

    await db('members').where({ id: memberId }).update({ device_user_id: '9' });
    await applyCommandResult(commandId, { status: 'done' });

    const member = await db('members').where({ id: memberId }).first();
    expect(member.device_user_id).toBe('9');
  });

  it('leaves device_user_id untouched when a delete command fails', async () => {
    const memberId = await makeMember({ member: { device_user_id: '7' } });
    const { commandId } = await queueDeleteCommand(memberId);

    await applyCommandResult(commandId, { status: 'failed', errorMessage: 'device unreachable' });

    const member = await db('members').where({ id: memberId }).first();
    expect(member.device_user_id).toBe('7');
  });
});
