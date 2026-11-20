import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { db } from '../../db/connection.js';
import { config } from '../../config.js';
import { AppError } from '../../shared/errors.js';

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
