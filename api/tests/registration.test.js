import { describe, it, expect, beforeEach, vi } from 'vitest';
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

  it('rejects an unsupported mimetype with 400 and creates no row', async () => {
    const pkg = await makePackage({ active: true });
    const account = await makeBankAccount({ active: true });
    const res = await request(app)
      .post('/api/public/registration-requests')
      .field('name', 'Bad File')
      .field('gender', 'male')
      .field('phone', '03009999999')
      .field('packageId', String(pkg))
      .field('accountId', String(account))
      .attach('proofImage', Buffer.from('not an image'), { filename: 'proof.txt', contentType: 'text/plain' });

    expect(res.status).toBe(400);
    const count = await db('registration_requests').count('* as c').first();
    expect(Number(count.c)).toBe(0);
  });

  it('rejects a second pending request from the same phone with 409', async () => {
    const pkg = await makePackage({ active: true });
    const account = await makeBankAccount({ active: true });
    const uploadDir = path.resolve('uploads/registration-proofs');
    const submit = () =>
      request(app)
        .post('/api/public/registration-requests')
        .field('name', 'Dup Phone')
        .field('gender', 'male')
        .field('phone', '03008888888')
        .field('packageId', String(pkg))
        .field('accountId', String(account))
        .attach('proofImage', path.join(FIXTURE_DIR, 'proof.jpg'));

    const first = await submit();
    expect(first.status).toBe(201);
    const row = await db('registration_requests').where({ id: first.body.id }).first();
    fs.unlinkSync(path.resolve('uploads/registration-proofs', path.basename(row.proof_image_path)));

    // multer writes the upload before the service rejects the duplicate, so track new files to remove them.
    const before = new Set(fs.readdirSync(uploadDir));
    const second = await submit();
    expect(second.status).toBe(409);
    for (const file of fs.readdirSync(uploadDir)) {
      if (!before.has(file)) fs.unlinkSync(path.join(uploadDir, file));
    }
  });

  it('rate limits after 5 requests from one IP within an hour', async () => {
    // The submit limiter is module-level and shared by every POST in this file, so load a fresh app
    // instance (with its own limiter) so earlier submissions in this file don't consume the quota.
    vi.resetModules();
    const { createApp: createFreshApp } = await import('../src/app.js');
    const freshApp = createFreshApp();

    const pkg = await makePackage({ active: true });
    const account = await makeBankAccount({ active: true });
    const submit = (phone) =>
      request(freshApp)
        .post('/api/public/registration-requests')
        .field('name', 'Rate Limited')
        .field('gender', 'male')
        .field('phone', phone)
        .field('packageId', String(pkg))
        .field('accountId', String(account))
        .attach('proofImage', path.join(FIXTURE_DIR, 'proof.jpg'));

    for (let i = 0; i < 5; i += 1) {
      const res = await submit(`03007${String(i).padStart(6, '0')}`);
      expect(res.status).toBe(201);
    }
    // Sent without the file: when the limiter answers 429 mid-upload, the socket is reset before the
    // multipart body is consumed, which surfaces as ECONNRESET instead of the 429 response.
    const sixth = await request(freshApp)
      .post('/api/public/registration-requests')
      .field('name', 'Rate Limited')
      .field('gender', 'male')
      .field('phone', '03007999999')
      .field('packageId', String(pkg))
      .field('accountId', String(account));
    expect(sixth.status).toBe(429);

    const rows = await db('registration_requests').where({ name: 'Rate Limited' });
    for (const row of rows) {
      fs.unlinkSync(path.resolve('uploads/registration-proofs', path.basename(row.proof_image_path)));
    }
  });
});
