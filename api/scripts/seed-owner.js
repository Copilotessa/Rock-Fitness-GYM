import { db } from '../src/db/connection.js';
import { createUser } from '../src/modules/auth/auth.service.js';

const username = process.env.OWNER_USERNAME;
const password = process.env.OWNER_PASSWORD;

if (!username || !password) {
  console.error('Set OWNER_USERNAME and OWNER_PASSWORD (password at least 8 chars).');
  process.exit(1);
}

if (password.length < 8 || password.length > 100) {
  console.error('OWNER_PASSWORD must be 8 to 100 characters.');
  process.exit(1);
}

try {
  const existing = await db('users').where({ username }).first();
  if (existing) {
    console.log(`User "${username}" already exists, nothing to do.`);
  } else {
    await createUser({ username, displayName: 'Owner', password, role: 'owner' });
    console.log(`Owner "${username}" created.`);
  }
} finally {
  await db.destroy();
}
