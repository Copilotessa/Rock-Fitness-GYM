import { describe, it, expect, beforeEach } from 'vitest';
import { db } from '../src/db/connection.js';
import { resetDb } from './helpers.js';

beforeEach(resetDb);

const cols = async (table) => Object.keys(await db(table).columnInfo());

describe('plan 2 schema', () => {
  it('has the expected columns', async () => {
    expect(await cols('packages')).toEqual(
      expect.arrayContaining(['id', 'name', 'gender', 'period', 'price', 'active']),
    );
    expect(await cols('trainers')).toEqual(
      expect.arrayContaining(['id', 'name', 'phone', 'is_personal_trainer', 'is_gym_trainer', 'status']),
    );
    expect(await cols('members')).toEqual(
      expect.arrayContaining([
        'id', 'member_code', 'name', 'relative_name', 'gender', 'phone', 'nic', 'address',
        'height_cm', 'weight_kg', 'photo_path', 'status', 'blocked', 'join_date', 'device_user_id',
      ]),
    );
    expect(await cols('memberships')).toEqual(
      expect.arrayContaining([
        'id', 'member_id', 'package_id', 'trainer_id', 'admission_fee', 'monthly_fee',
        'trainer_fee', 'trainer_commission_pct', 'start_date', 'expiry_date', 'is_current',
      ]),
    );
    expect(await cols('freezes')).toEqual(
      expect.arrayContaining(['id', 'membership_id', 'start_date', 'days', 'reason', 'approved_by', 'ended_on']),
    );
    expect(await cols('notes')).toEqual(
      expect.arrayContaining(['id', 'member_id', 'author_id', 'text', 'created_at']),
    );
  });

  it('returns DATE as a string and DECIMAL as a number', async () => {
    await db('packages').insert({ name: 'Gold', period: 'monthly', price: 1500.5 });
    const [pkg] = await db('packages');
    expect(pkg.price).toBe(1500.5);
    const [id] = await db('members').insert({ name: 'A', gender: 'male', phone: '1', join_date: '2026-11-20' });
    const member = await db('members').where({ id }).first();
    expect(member.join_date).toBe('2026-11-20');
  });
});
