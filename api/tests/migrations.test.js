import { describe, it, expect } from 'vitest';
import { db } from '../src/db/connection.js';

describe('migrations', () => {
  it('creates users table with expected columns', async () => {
    const cols = Object.keys(await db('users').columnInfo());
    expect(cols).toEqual(
      expect.arrayContaining([
        'id', 'username', 'display_name', 'password_hash', 'role', 'status', 'last_login_at',
      ]),
    );
  });

  it('creates audit_log table with expected columns', async () => {
    const cols = Object.keys(await db('audit_log').columnInfo());
    expect(cols).toEqual(
      expect.arrayContaining([
        'id', 'actor_id', 'entity', 'entity_id', 'action', 'before_json', 'after_json', 'created_at',
      ]),
    );
  });
});
