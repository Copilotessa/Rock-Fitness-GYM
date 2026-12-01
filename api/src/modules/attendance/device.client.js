import ZKLib from 'node-zklib';

const CMD_USER_WRQ = 8;
const CMD_STARTENROLL = 61;
const CMD_DEL_FPTMP = 134;
const CMD_DB_RRQ = 7;
const FCT_FINGERTMP = 2;
const CMD_ACK_OK = 2000;
const FINGER_INDEX = 0;

// Fingerprint-template request payload for CMD_DATA_WRRQ/readWithBuffer, mirroring
// the format node-zklib itself uses for REQUEST_DATA.GET_USERS/GET_ATTENDANCE_LOGS:
// flag(1) + command(uint16 LE) + fct(1) + ext(uint32 LE) + 3 zero padding bytes.
// `ext` does not scope the result on this device - it always returns the full
// template table, so matching uids must be filtered out client-side.
function buildFingerprintTemplateRequest() {
  const buf = Buffer.alloc(11);
  buf.writeUInt8(1, 0);
  buf.writeUInt16LE(CMD_DB_RRQ, 1);
  buf.writeUInt8(FCT_FINGERTMP, 3);
  buf.writeUInt32LE(0, 4);
  return buf;
}

// Parses the buffer returned by a fingerprint-template bulk read into individual
// records. Layout: 4-byte declared body size, then a sequence of records of
// size(uint16 LE) + uid(uint16 LE) + fid(uint8) + valid(uint8) + template bytes.
function parseFingerprintTemplates(data) {
  const records = [];
  let body = data.subarray(4);
  while (body.length >= 6) {
    const size = body.readUInt16LE(0);
    if (size < 6 || size > body.length) break;
    records.push({
      uid: body.readUInt16LE(2),
      fid: body.readUInt8(4),
      valid: body.readUInt8(5),
    });
    body = body.subarray(size);
  }
  return records;
}

// Payloads for CMD_STARTENROLL / CMD_DEL_FPTMP over TCP, matching the real ZK
// protocol (confirmed against pyzk's enroll_user/delete_user_template): a
// 24-byte ASCII string of the user's *userId* (not the binary uid!), padded
// with zero bytes, followed by the finger index. The device reads this field
// as a C-string - sending the uid as raw binary instead makes it misread a
// stray byte as a 1-character userId, silently create a brand new user with
// that userId, and attach the real scan there instead of to the intended uid.
function buildStartEnrollPayload(userId) {
  const buf = Buffer.alloc(26);
  buf.write(String(userId), 0, 24, 'ascii');
  buf.writeInt8(FINGER_INDEX, 24);
  buf.writeInt8(1, 25);
  return buf;
}

function buildDeleteTemplatePayload(userId) {
  const buf = Buffer.alloc(25);
  buf.write(String(userId), 0, 24, 'ascii');
  buf.writeUInt8(FINGER_INDEX, 24);
  return buf;
}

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

// Puts the device into its native fingerprint-capture UI (on-device "press a
// finger 3 times" flow) for the given uid, so a physical scan actually records
// a template. Must be called for enrollment to do anything on the device side -
// writeUser alone only writes the name/uid record and never triggers capture.
export async function startEnroll(host, port, uid) {
  return withDevice(host, port, async (zk) => {
    const userId = String(uid);

    // A re-enroll leaves a valid template at this uid/finger from the prior
    // enrollment. The device rejects CMD_STARTENROLL (ack CMD_ACK_ERROR) while
    // that template exists, so it must be cleared first. Ignore the ack here -
    // deleting a template that was never there is expected to fail harmlessly.
    try {
      await zk.executeCmd(CMD_DEL_FPTMP, buildDeleteTemplatePayload(userId));
    } catch {
      // ignore - device may not support this command or had nothing to delete
    }

    const reply = await zk.executeCmd(CMD_STARTENROLL, buildStartEnrollPayload(userId));
    const code = reply.readUInt16LE(0);
    if (code !== CMD_ACK_OK) {
      throw new Error(`Device rejected start-enroll (code ${code})`);
    }
  });
}

export async function getUserTemplateExists(host, port, uid) {
  return withDevice(host, port, async (zk) => {
    await zk.zklibTcp.freeData();
    let data;
    try {
      const req = buildFingerprintTemplateRequest();
      const result = await zk.zklibTcp.readWithBuffer(req);
      data = result.data;
    } finally {
      await zk.zklibTcp.freeData();
    }
    const records = parseFingerprintTemplates(data);
    return records.some((r) => r.uid === uid && r.valid === 1);
  });
}
