import ZKLib from 'node-zklib';

const CMD_USER_WRQ = 8;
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

async function withDevice(host, port, fn) {
  const zk = new ZKLib(host, port, 10000, 4000);
  await zk.createSocket();
  try {
    return await fn(zk);
  } finally {
    await zk.disconnect();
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
