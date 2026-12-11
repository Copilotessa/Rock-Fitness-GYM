import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import path from 'node:path';
import fs from 'fs';
import { createApp } from '../src/app.js';
import { db } from '../src/db/connection.js';
import { resetDb, makePackage, makeBankAccount, makeRegistrationRequest, tokenFor, cashAccountId } from './helpers.js';

const app = createApp();
const auth = (t) => ({ Authorization: `Bearer ${t}` });
const FIXTURE_DIR = path.resolve(__dirname, 'fixtures');
const UPLOAD_DIR = 'uploads/registration-proofs';

function removeProofFile(row) {
  fs.unlinkSync(path.resolve(UPLOAD_DIR, path.basename(row.proof_image_path)));
}

/** Builds a registration-request submission with sensible, overridable defaults. */
function submitRegistration(overrides = {}, { attach = true } = {}) {
  const fields = {
    name: 'Jane Visitor',
    gender: 'female',
    phone: '03001234567',
    ...overrides,
  };
  let req = request(app).post('/api/public/registration-requests');
  for (const [key, value] of Object.entries(fields)) {
    req = req.field(key, String(value));
  }
  if (attach) {
    req = req.attach('proofImage', path.join(FIXTURE_DIR, 'proof.jpg'));
  }
  return req;
}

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
    const res = await submitRegistration({
      name: 'Jane Visitor',
      gender: 'female',
      phone: '03001234567',
      packageId: pkgId,
      accountId,
    });

    expect(res.status).toBe(201);
    expect(res.body.id).toBeTypeOf('number');

    const row = await db('registration_requests').where({ id: res.body.id }).first();
    expect(row.status).toBe('pending');
    expect(Number(row.amount_due)).toBe(2500);

    removeProofFile(row);
  });

  it('POST /api/public/registration-requests without height/weight stores null, not 0', async () => {
    const pkgId = await makePackage({ active: true, price: 2500 });
    const accountId = await makeBankAccount({ active: true });
    const res = await submitRegistration({
      name: 'John Visitor',
      gender: 'male',
      phone: '03007654321',
      packageId: pkgId,
      accountId,
      heightCm: '',
      weightKg: '',
    });

    expect(res.status).toBe(201);

    const row = await db('registration_requests').where({ id: res.body.id }).first();
    expect(row.height_cm).toBeNull();
    expect(row.weight_kg).toBeNull();

    removeProofFile(row);
  });

  it('POST /api/public/registration-requests with a cash account succeeds without a proof image', async () => {
    const pkgId = await makePackage({ active: true, price: 1500 });
    const accountId = await cashAccountId();
    const res = await submitRegistration(
      { name: 'Cash Payer', gender: 'male', phone: '03006666666', packageId: pkgId, accountId },
      { attach: false },
    );

    expect(res.status).toBe(201);
    const row = await db('registration_requests').where({ id: res.body.id }).first();
    expect(row.proof_image_path).toBeNull();
  });

  it('rejects a non-cash account submission with 400 when no proof image is attached', async () => {
    const pkgId = await makePackage({ active: true });
    const accountId = await makeBankAccount({ active: true });
    const res = await submitRegistration(
      { name: 'No Proof', gender: 'male', phone: '03005555555', packageId: pkgId, accountId },
      { attach: false },
    );

    expect(res.status).toBe(400);
    const count = await db('registration_requests').count('* as c').first();
    expect(Number(count.c)).toBe(0);
  });

  it('rejects an unsupported mimetype with 400 and creates no row', async () => {
    const pkgId = await makePackage({ active: true });
    const accountId = await makeBankAccount({ active: true });
    const res = await submitRegistration(
      { name: 'Bad File', gender: 'male', phone: '03009999999', packageId: pkgId, accountId },
      { attach: false },
    ).attach('proofImage', Buffer.from('not an image'), { filename: 'proof.txt', contentType: 'text/plain' });

    expect(res.status).toBe(400);
    const count = await db('registration_requests').count('* as c').first();
    expect(Number(count.c)).toBe(0);
  });

  it('rejects a second pending request from the same phone with 409', async () => {
    const pkgId = await makePackage({ active: true });
    const accountId = await makeBankAccount({ active: true });
    const uploadDir = path.resolve(UPLOAD_DIR);
    const submit = () =>
      submitRegistration({ name: 'Dup Phone', gender: 'male', phone: '03008888888', packageId: pkgId, accountId });

    const first = await submit();
    expect(first.status).toBe(201);
    const row = await db('registration_requests').where({ id: first.body.id }).first();
    removeProofFile(row);

    // multer writes the upload before the service rejects the duplicate, so track new files to remove them.
    const before = new Set(fs.readdirSync(uploadDir));
    const second = await submit();
    expect(second.status).toBe(409);
    for (const file of fs.readdirSync(uploadDir)) {
      if (!before.has(file)) fs.unlinkSync(path.join(uploadDir, file));
    }
  });

  it('rate limits after 5 requests from one IP within an hour', async () => {
    // resetDb() (via resetSubmitLimiter()) clears the submission limiter before this test runs, so the
    // shared `app` instance starts with a fresh quota here, matching the limiter's configured max of 5.
    const pkgId = await makePackage({ active: true });
    const accountId = await makeBankAccount({ active: true });

    const ids = [];
    for (let i = 0; i < 5; i += 1) {
      const res = await submitRegistration({
        name: 'Rate Limited',
        gender: 'male',
        phone: `03007${String(i).padStart(6, '0')}`,
        packageId: pkgId,
        accountId,
      });
      expect(res.status).toBe(201);
      ids.push(res.body.id);
    }
    // Sent without the file: when the limiter answers 429 mid-upload, the socket is reset before the
    // multipart body is consumed, which surfaces as ECONNRESET instead of the 429 response.
    const sixth = await submitRegistration(
      { name: 'Rate Limited', gender: 'male', phone: '03007999999', packageId: pkgId, accountId },
      { attach: false },
    );
    expect(sixth.status).toBe(429);

    const rows = await db('registration_requests').whereIn('id', ids);
    for (const row of rows) {
      removeProofFile(row);
    }
  });
});

describe('staff registration review', () => {
  it('GET /api/registration-requests/:id/proof requires auth', async () => {
    const reg = await makeRegistrationRequest();
    const res = await request(app).get(`/api/registration-requests/${reg.id}/proof`);
    expect(res.status).toBe(401);
  });

  it('approves a pending request: creates member, records payment, marks approved', async () => {
    const t = await tokenFor(app, 'owner');
    const pkgId = await makePackage({ active: true, price: 1800 });
    const accountId = await makeBankAccount({ active: true });
    const reg = await makeRegistrationRequest({ package_id: pkgId, account_id: accountId, amount_due: 1800 });

    const res = await request(app)
      .post(`/api/registration-requests/${reg.id}/approve`)
      .set(auth(t));

    expect(res.status).toBe(200);
    const row = await db('registration_requests').where({ id: reg.id }).first();
    expect(row.status).toBe('approved');
    expect(row.member_id).not.toBeNull();

    const member = await db('members').where({ id: row.member_id }).first();
    expect(member).toBeTruthy();

    const payment = await db('fee_payments').where({ member_id: row.member_id }).first();
    expect(payment).toBeTruthy();
    expect(Number(payment.paid)).toBe(1800);
  });

  it('approving twice returns 409 the second time, and creates only one member/payment', async () => {
    const t = await tokenFor(app, 'owner');
    const reg = await makeRegistrationRequest();
    const first = await request(app)
      .post(`/api/registration-requests/${reg.id}/approve`)
      .set(auth(t));
    expect(first.status).toBe(200);
    const second = await request(app)
      .post(`/api/registration-requests/${reg.id}/approve`)
      .set(auth(t));
    expect(second.status).toBe(409);

    const row = await db('registration_requests').where({ id: reg.id }).first();
    const members = await db('members').where({ id: row.member_id });
    expect(members).toHaveLength(1);
    const payments = await db('fee_payments').where({ member_id: row.member_id });
    expect(payments).toHaveLength(1);
  });

  it('approving twice in quick succession never creates two members', async () => {
    // Coarse smoke/regression test: Promise.all does not guarantee both requests clear the
    // pre-read check before either writes, so this does not reliably exercise the atomic
    // conditional-update path itself (see the deterministic test below for that). It's still
    // useful as a regression check that concurrent approvals never double-create.
    const t = await tokenFor(app, 'owner');
    const reg = await makeRegistrationRequest();

    const [first, second] = await Promise.all([
      request(app).post(`/api/registration-requests/${reg.id}/approve`).set(auth(t)),
      request(app).post(`/api/registration-requests/${reg.id}/approve`).set(auth(t)),
    ]);

    const statuses = [first.status, second.status].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 409]);

    const row = await db('registration_requests').where({ id: reg.id }).first();
    expect(row.status).toBe('approved');
    const members = await db('members').where({ id: row.member_id });
    expect(members).toHaveLength(1);
    const payments = await db('fee_payments').where({ member_id: row.member_id });
    expect(payments).toHaveLength(1);
  });

  it('approve returns 409 via the atomic conditional-update when the row is already approved', async () => {
    // Deterministically exercises the `affected === 0` branch of claimPending's conditional
    // UPDATE ... WHERE status = 'pending': pre-setting the row to 'approved' before the request
    // is sent means the UPDATE's WHERE clause matches 0 rows, so the fallback read finds the row
    // exists but isn't pending, and claimPending throws the 409.
    const t = await tokenFor(app, 'owner');
    const reg = await makeRegistrationRequest();

    await db('registration_requests').where({ id: reg.id }).update({ status: 'approved' });

    const res = await request(app)
      .post(`/api/registration-requests/${reg.id}/approve`)
      .set(auth(t));
    expect(res.status).toBe(409);

    const row = await db('registration_requests').where({ id: reg.id }).first();
    expect(row.member_id).toBeNull();
    const members = await db('members');
    expect(members).toHaveLength(0);
    const payments = await db('fee_payments');
    expect(payments).toHaveLength(0);
  });

  it('non-owner staff cannot approve a registration request', async () => {
    const staff = await tokenFor(app, 'staff');
    const reg = await makeRegistrationRequest();
    const res = await request(app)
      .post(`/api/registration-requests/${reg.id}/approve`)
      .set(auth(staff));
    expect(res.status).toBe(403);
  });

  it('non-owner staff cannot reject a registration request', async () => {
    const staff = await tokenFor(app, 'staff');
    const reg = await makeRegistrationRequest();
    const res = await request(app)
      .post(`/api/registration-requests/${reg.id}/reject`)
      .set(auth(staff))
      .send({ reason: 'Could not verify payment' });
    expect(res.status).toBe(403);
  });

  it('rejects a pending request with a reason, creates no member', async () => {
    const t = await tokenFor(app, 'owner');
    const reg = await makeRegistrationRequest();
    const res = await request(app)
      .post(`/api/registration-requests/${reg.id}/reject`)
      .set(auth(t))
      .send({ reason: 'Could not verify payment' });

    expect(res.status).toBe(200);
    const row = await db('registration_requests').where({ id: reg.id }).first();
    expect(row.status).toBe('rejected');
    expect(row.rejection_reason).toBe('Could not verify payment');
    expect(row.member_id).toBeNull();
  });
});
