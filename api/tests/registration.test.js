import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import path from 'node:path';
import fs from 'fs';
import { createApp } from '../src/app.js';
import { db } from '../src/db/connection.js';
import { resetDb, makePackage, makeBankAccount } from './helpers.js';

const app = createApp();
const FIXTURE_DIR = path.resolve(__dirname, 'fixtures');

beforeEach(async () => {
  await resetDb();
});

describe('public registration endpoints', () => {
  it('GET /api/public/packages returns only active packages', async () => {
    const activeId = await makePackage({ active: true });
    await makePackage({ active: false });
    const res = await request(app).get('/api/public/packages');
    expect(res.status).toBe(200);
    expect(res.body.packages.map((p) => p.id)).toEqual([activeId]);
    expect(res.body.packages[0]).toEqual(
      expect.objectContaining({ id: activeId, name: expect.any(String), period: expect.any(String), price: expect.any(Number), gender: expect.any(String) }),
    );
  });

  it('GET /api/public/accounts returns only active accounts, no balance', async () => {
    const activeId = await makeBankAccount({ active: true });
    const inactiveId = await makeBankAccount({ active: false });
    const res = await request(app).get('/api/public/accounts');
    expect(res.status).toBe(200);
    const ids = res.body.accounts.map((a) => a.id);
    expect(ids).toContain(activeId);
    expect(ids).not.toContain(inactiveId);
    const account = res.body.accounts.find((a) => a.id === activeId);
    expect(account.balance).toBeUndefined();
  });

  it('POST /api/public/registration-requests with valid data + image returns 201', async () => {
    const pkgId = await makePackage({ active: true, price: 2500 });
    const accountId = await makeBankAccount({ active: true });
    const res = await request(app)
      .post('/api/public/registration-requests')
      .field('name', 'Jane Visitor')
      .field('gender', 'female')
      .field('phone', '03001234567')
      .field('packageId', String(pkgId))
      .field('accountId', String(accountId))
      .attach('proofImage', path.join(FIXTURE_DIR, 'proof.jpg'));

    expect(res.status).toBe(201);
    expect(res.body.id).toBeTypeOf('number');

    const row = await db('registration_requests').where({ id: res.body.id }).first();
    expect(row.status).toBe('pending');
    expect(Number(row.amount_due)).toBe(2500);

    fs.unlinkSync(path.resolve('uploads/registration-proofs', path.basename(row.proof_image_path)));
  });

  it('POST /api/public/registration-requests without height/weight stores null, not 0', async () => {
    const pkgId = await makePackage({ active: true, price: 2500 });
    const accountId = await makeBankAccount({ active: true });
    const res = await request(app)
      .post('/api/public/registration-requests')
      .field('name', 'John Visitor')
      .field('gender', 'male')
      .field('phone', '03007654321')
      .field('packageId', String(pkgId))
      .field('accountId', String(accountId))
      .field('heightCm', '')
      .field('weightKg', '')
      .attach('proofImage', path.join(FIXTURE_DIR, 'proof.jpg'));

    expect(res.status).toBe(201);

    const row = await db('registration_requests').where({ id: res.body.id }).first();
    expect(row.height_cm).toBeNull();
    expect(row.weight_kg).toBeNull();

    fs.unlinkSync(path.resolve('uploads/registration-proofs', path.basename(row.proof_image_path)));
  });
});
