import ZKLib from 'node-zklib';

const CMD_USER_WRQ = 8;
const CMD_DELETE_USER = 18;
const CMD_STARTENROLL = 61;
const CMD_CANCELCAPTURE = 62;
const CMD_GET_FREE_SIZES = 50;
const CMD_ACK_OK = 2000;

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

async function withDevice(host, port, fn) {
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

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Writes the user record (assigning the device_user_id slot), remotely opens
// the device's fingerprint-capture UI for that uid, then polls the device's
// finger-template count until it increases (scan completed) or timeoutMs
// elapses. Always cancels capture mode on the device before returning.
export async function enrollFingerprint(host, port, { uid, name, userId, timeoutMs, pollMs }) {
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

    const fingerCountBefore = await getFingerCount(zk);

    const triggerPayload = Buffer.alloc(4);
    triggerPayload.writeUInt16LE(uid, 0);
    await zk.executeCmd(CMD_STARTENROLL, triggerPayload);

    const deadline = Date.now() + timeoutMs;
    let scanned = false;
    while (Date.now() < deadline) {
      await sleep(pollMs);
      const fingerCountNow = await getFingerCount(zk);
      if (fingerCountNow > fingerCountBefore) {
        scanned = true;
        break;
      }
    }

    try {
      await zk.executeCmd(CMD_CANCELCAPTURE, '');
    } catch {
      // best-effort; device may already have exited capture mode
    }

    if (!scanned) {
      throw new Error('Timed out waiting for fingerprint scan');
    }
  });
}
