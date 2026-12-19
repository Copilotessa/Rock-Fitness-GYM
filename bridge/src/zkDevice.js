import ZKLib from 'node-zklib';
import { createTCPHeader } from 'node-zklib/utils.js';

const CMD_USER_WRQ = 8;
const CMD_DELETE_USER = 18;
const CMD_STARTVERIFY = 60;
const CMD_STARTENROLL = 61;
const CMD_CANCELCAPTURE = 62;
const CMD_GET_FREE_SIZES = 50;
const CMD_REG_EVENT = 500;
const CMD_ACK_OK = 2000;
const USHRT_MAX = 65535;

function buildUserRecord({ uid, role, password, name, cardno, userId }) {
  const buf = Buffer.alloc(72);
  buf.writeUInt16LE(uid, 0);
  buf.writeUInt16LE(role, 2);
  buf.write(password, 3, 8, 'ascii');
  buf.write(name, 11, 24, 'ascii');
  buf.writeUInt16LE(cardno, 35);
  buf.write(String(userId), 48, 9, 'ascii');
  return buf;
}

// node-zklib rejects with a ZKError object (not an Error instance - no real
// .message), so every caught err.message upstream of this file was coming
// through as undefined. Normalize it here, once, so logs and error_message
// fields actually say why the device call failed.
function normalizeDeviceError(err) {
  if (err instanceof Error) return err;
  const message = (typeof err?.toast === 'function' && err.toast())
    || err?.err?.message
    || err?.err?.code
    || String(err);
  return new Error(message);
}

// The K50 (like most ZK devices) only accepts one active TCP session. The
// attendance loop and command loop run on independent timers, so without
// serializing here they can both connect at once - the device then rejects
// commands on either connection (observed live as STARTENROLL failing with
// ACK_ERROR while the attendance loop's connection succeeded in between).
let deviceQueue = Promise.resolve();

function withDevice(host, port, fn) {
  const task = deviceQueue.then(() => connectAndRun(host, port, fn));
  deviceQueue = task.then(() => {}, () => {});
  return task;
}

async function connectAndRun(host, port, fn) {
  const zk = new ZKLib(host, port, 10000, 4000);
  try {
    await zk.createSocket();
    return await fn(zk);
  } catch (err) {
    throw normalizeDeviceError(err);
  } finally {
    await zk.disconnect().catch(() => {});
  }
}

export async function fetchUsers(host, port) {
  return withDevice(host, port, async (zk) => {
    const { data } = await zk.getUsers();
    return data;
  });
}

export async function fetchAttendances(host, port) {
  return withDevice(host, port, async (zk) => {
    const { data } = await zk.getAttendances();
    return data;
  });
}

export async function writeUser(host, port, { uid, name, userId }) {
  return withDevice(host, port, async (zk) => {
    const record = buildUserRecord({
      uid,
      role: 0,
      password: '',
      name,
      cardno: 0,
      userId,
    });
    const reply = await zk.executeCmd(CMD_USER_WRQ, record);
    const code = reply.readUInt16LE(0);
    if (code !== CMD_ACK_OK) {
      throw new Error(`Device rejected user write (code ${code})`);
    }
  });
}

// Removes a user (and their fingerprint template) from the device by uid, so
// the slot can be reassigned to someone else.
export async function deleteUser(host, port, uid) {
  return withDevice(host, port, async (zk) => {
    const payload = Buffer.alloc(2);
    payload.writeUInt16LE(uid, 0);
    await zk.executeCmd(CMD_DELETE_USER, payload);
  });
}

// Fingerprint template count sits at byte offset 32 of the CMD_GET_FREE_SIZES
// reply (verified against a live K50: this value increases by 1 each time a
// finger is actually scanned and stored, unlike the per-user template check).
async function getFingerCount(zk) {
  const data = await zk.executeCmd(CMD_GET_FREE_SIZES, '');
  return data.readUInt32LE(32);
}

// Acks an unsolicited event packet pushed by the device during a capture
// session. Ported from pyzk's __ack_ok: this reply uses a fixed replyId
// (USHRT_MAX - 1), not the normal incrementing sequence executeCmd uses, and
// is written straight to the socket rather than through executeCmd (which
// would try to pair it with a one-shot response read).
function ackEventOk(zklibTcp) {
  const header = createTCPHeader(CMD_ACK_OK, zklibTcp.sessionId, USHRT_MAX - 1, Buffer.alloc(0));
  zklibTcp.socket.write(header);
}

// Reads raw packets the device pushes to the already-open socket during an
// enroll capture session (3 finger presses), ack-ing each one, until it sees
// a terminal status code or timeoutMs elapses. Ported byte-for-byte from
// pyzk's enroll_user(): offset 16 in each raw packet (8-byte TCP framing + 8
// -byte ZK header) is the capture status - 0 success, 4/6 timeout/failed, 5
// duplicate finger, 0x64 one press done, keep waiting for the next.
function waitForEnrollResult(zklibTcp, timeoutMs) {
  return new Promise((resolve, reject) => {
    const socket = zklibTcp.socket;
    let settled = false;

    const timer = setTimeout(() => {
      finish(() => reject(new Error('Timed out waiting for fingerprint scan')));
    }, timeoutMs);

    function finish(action) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.removeListener('data', onData);
      action();
    }

    function onData(data) {
      ackEventOk(zklibTcp);
      if (data.length <= 16) return;
      const res = data.readUInt16LE(16);
      if (res === 0) {
        finish(() => resolve());
      } else if (res === 5) {
        finish(() => reject(new Error('Finger already enrolled on this device (duplicate)')));
      } else if (res === 4 || res === 6) {
        finish(() => reject(new Error('Fingerprint scan timed out or failed on device')));
      }
      // res === 0x64 (100): one press registered, 2 more to go - keep waiting.
    }

    socket.on('data', onData);
  });
}

// Puts the device into a genuine remote capture session and waits for the
// member to scan their finger, instead of requiring staff to trigger the
// scan on the device's own menu. Ported from pyzk's enroll_user(), which is
// known to work against real ZKTeco capture-enabled firmware - the original
// hand-rolled CMD_STARTENROLL attempt here used the wrong payload shape and
// polled an unrelated command mid-capture, which likely reset the device's
// capture state before it ever got a real scan.
export async function enrollFingerprint(host, port, { uid, name, userId, timeoutMs }) {
  return withDevice(host, port, async (zk) => {
    const record = buildUserRecord({
      uid,
      role: 0,
      password: '',
      name,
      cardno: 0,
      userId,
    });
    const writeReply = await zk.executeCmd(CMD_USER_WRQ, record);
    const writeCode = writeReply.readUInt16LE(0);
    if (writeCode !== CMD_ACK_OK) {
      throw new Error(`Device rejected user write (code ${writeCode})`);
    }

    const zklibTcp = zk.zklibTcp;

    // pyzk's enroll_user() cancels any in-progress capture, then explicitly
    // puts the device into verify mode before STARTENROLL - skipping this
    // leaves the device in a state that rejects STARTENROLL outright (ACK_ERROR).
    await zk.executeCmd(CMD_CANCELCAPTURE, '');
    await zk.executeCmd(CMD_STARTVERIFY, '');

    const payload = Buffer.alloc(26);
    payload.write(String(userId), 0, 24, 'ascii');
    payload.writeInt8(0, 24); // temp_id - always 0, this is a single-template enroll
    payload.writeInt8(0, 25); // reserved - pyzk packs a literal 0 here, not a flag

    const startReply = await zk.executeCmd(CMD_STARTENROLL, payload);
    const startCode = startReply.readUInt16LE(0);
    if (startCode !== CMD_ACK_OK) {
      throw new Error(`Device rejected enroll start (code ${startCode})`);
    }

    // Registers for the async capture-progress events the device pushes next.
    const regEventPayload = Buffer.alloc(4);
    regEventPayload.writeUInt32LE(1, 0);
    await zk.executeCmd(CMD_REG_EVENT, regEventPayload);

    try {
      await waitForEnrollResult(zklibTcp, timeoutMs);
    } finally {
      await zk.executeCmd(CMD_REG_EVENT, Buffer.alloc(4)).catch(() => {});
      await zk.executeCmd(CMD_CANCELCAPTURE, '').catch(() => {});
      await zk.executeCmd(CMD_STARTVERIFY, '').catch(() => {});
    }
  });
}
