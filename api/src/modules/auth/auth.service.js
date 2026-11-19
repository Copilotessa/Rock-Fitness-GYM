import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { db } from '../../db/connection.js';
import { config } from '../../config.js';
import { AppError } from '../../shared/errors.js';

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
  const ok = user && user.status === 'active' && (await bcrypt.compare(password, user.password_hash));
  if (!ok) {
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid username or password');
  }
  await db('users').where({ id: user.id }).update({ last_login_at: db.fn.now() });
  const token = jwt.sign({ sub: user.id, role: user.role }, config.jwtSecret, {
    expiresIn: config.jwtExpiresIn,
  });
  return { token, user: publicUser(user) };
}
