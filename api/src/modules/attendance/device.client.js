import ZKLib from 'node-zklib';

const CMD_USER_WRQ = 8;
// Undocumented device command for reading one user's fingerprint template by
// (uid, finger index) - CMD_USERTEMP_RRQ (9) is a different, bulk-read command.
const CMD_GET_USERTEMP = 88;
const CMD_ACK_OK = 2000;
const CMD_PREPARE_DATA = 1500;
const CMD_DATA = 1501;
const FINGER_INDEX = 0;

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

export async function getUserTemplateExists(host, port, uid) {
  return withDevice(host, port, async (zk) => {
    const payload = Buffer.alloc(3);
    payload.writeUInt16LE(uid, 0);
    payload.writeInt8(FINGER_INDEX, 2);
    const reply = await zk.executeCmd(CMD_GET_USERTEMP, payload);
    const code = reply.readUInt16LE(0);
    return code === CMD_DATA || code === CMD_PREPARE_DATA;
  });
}
