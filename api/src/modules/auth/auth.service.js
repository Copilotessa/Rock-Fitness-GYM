import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { db } from '../../db/connection.js';
import { config } from '../../config.js';
import { AppError } from '../../shared/errors.js';
import { recordAudit } from '../audit/audit.service.js';

// Compared against when the username does not exist, so response time does not reveal valid usernames.
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 10);

export function publicUser(row) {
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    role: row.role,
  };
}

export async function getUserById(id) {
  return db('users').where({ id }).first();
}

/**
 * Canonical limiter key. Existing accounts use their id (case/accent variants share a bucket);
 * unknown names get their own per-name bucket so a missing account behaves exactly like a real one.
 */
export async function loginKeyFor(username) {
  const row = await db('users').where({ username }).first('id');
  if (row) return `id:${row.id}`;
  // Mimic the DB's accent/case-insensitive, trailing-space-insensitive collation for unknown names.
  const folded = username.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().replace(/ +$/, '');
  return `name:${folded}`;
}

export async function createUser({ username, displayName, password, role = 'staff' }) {
  const passwordHash = await bcrypt.hash(password, 10);
  try {
    const [id] = await db('users').insert({
      username,
      display_name: displayName,
      password_hash: passwordHash,
      role,
    });
    return id;
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') {
      throw new AppError(409, 'USERNAME_TAKEN', 'That username is already in use');
    }
    throw err;
  }
}

export async function login(username, password) {
  const user = await db('users').where({ username }).first();
  const match = await bcrypt.compare(password, user?.password_hash ?? DUMMY_HASH);
  if (!user || !match || user.status !== 'active') {
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid username or password');
  }
  await db('users').where({ id: user.id }).update({ last_login_at: db.fn.now() });
  const token = jwt.sign({ sub: user.id, role: user.role }, config.jwtSecret, {
    expiresIn: config.jwtExpiresIn,
    algorithm: 'HS256',
  });
  return { token, user: publicUser(user) };
}

export async function updateUser(id, patch, actorId) {
  return db.transaction(async (trx) => {
    const user = await trx('users').where({ id }).forUpdate().first();
    if (!user) throw new AppError(404, 'NOT_FOUND', 'User not found');
    const changesAccess =
      (patch.role && patch.role !== user.role) || (patch.status && patch.status !== user.status);
    if (changesAccess && id === actorId) {
      throw new AppError(409, 'SELF_CHANGE', 'You cannot change your own role or status');
    }
    const losesOwner =
      user.role === 'owner' &&
      user.status === 'active' &&
      ((patch.role && patch.role !== 'owner') || patch.status === 'disabled');
    if (losesOwner) {
      const others = await trx('users')
        .where({ role: 'owner', status: 'active' })
        .whereNot({ id })
        .forUpdate()
        .count({ n: '*' })
        .first();
      if (Number(others.n) === 0) {
        throw new AppError(409, 'LAST_OWNER', 'There must be at least one active owner');
      }
    }
    const cols = {};
    if (patch.displayName !== undefined) cols.display_name = patch.displayName;
    if (patch.role !== undefined) cols.role = patch.role;
    if (patch.status !== undefined) cols.status = patch.status;
    await trx('users').where({ id }).update(cols);
    const after = await trx('users').where({ id }).first();
    await recordAudit(
      {
        actorId,
        entity: 'user',
        entityId: id,
        action: 'update',
        before: { ...publicUser(user), status: user.status },
        after: { ...publicUser(after), status: after.status },
      },
      trx,
    );
    return after;
  });
}

export async function resetPassword(id, password, actorId) {
  const user = await db('users').where({ id }).first();
  if (!user) throw new AppError(404, 'NOT_FOUND', 'User not found');
  const hash = await bcrypt.hash(password, 10);
  await db.transaction(async (trx) => {
    await trx('users').where({ id }).update({ password_hash: hash });
    await recordAudit({ actorId, entity: 'user', entityId: id, action: 'reset-password' }, trx);
  });
}
