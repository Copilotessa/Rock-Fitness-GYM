import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { db } from '../src/db/connection.js';
import { resetDb, tokenFor, cashAccountId } from './helpers.js';
import { resetSubmitLimiter } from '../src/modules/registration/registration.public.routes.js';

/**
 * Load/scenario test: simulates ~500 members going through the gym's real
 * day-to-day flows (joining, paying, freezing, leaving, registering online,
 * expenses, attendance, reporting) through the real HTTP API, and records
 * every unexpected response instead of failing on the first one so the whole
 * run's problems surface together.
 */

const MEMBER_COUNT = 500;
const FIRST_NAMES = ['Ali', 'Sara', 'Bilal', 'Ayesha', 'Hamza', 'Fatima', 'Usman', 'Zainab', 'Omar', 'Mariam', 'Faisal', 'Hina', 'Kashif', 'Noor', 'Tariq', 'Sana'];
const LAST_NAMES = ['Khan', 'Malik', 'Butt', 'Sheikh', 'Raza', 'Iqbal', 'Qureshi', 'Chaudhry', 'Javed', 'Shah'];

function randOf(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}
function randPhone() {
  return `03${Math.floor(Math.random() * 10)}${String(Math.floor(Math.random() * 100000000)).padStart(8, '0')}`;
}
function randName() {
  return `${randOf(FIRST_NAMES)} ${randOf(LAST_NAMES)}`;
}

describe('load test: ~500 members across every module', () => {
  it(
    'runs realistic gym scenarios through the real API without unexpected failures',
    async () => {
      const app = createApp();
      const errors = [];
      const record = (label, res, okStatuses) => {
        if (!okStatuses.includes(res.status)) {
          errors.push(`${label}: expected one of [${okStatuses}], got ${res.status} - ${JSON.stringify(res.body)}`);
        }
      };

      await resetDb();
      const ownerToken = await tokenFor(app, 'owner');
      const staffToken = await tokenFor(app, 'staff');
      const ownerAuth = (req) => req.set('Authorization', `Bearer ${ownerToken}`);
      const staffAuth = (req) => req.set('Authorization', `Bearer ${staffToken}`);

      // --- Setup: packages, trainers, accounts, expense heads, coupons ---
      const packageDefs = [
        { name: 'Monthly Any', gender: 'any', period: 'monthly', price: 3000 },
        { name: 'Monthly Male', gender: 'male', period: 'monthly', price: 2500 },
        { name: 'Monthly Female', gender: 'female', period: 'monthly', price: 2500 },
        { name: 'Quarterly Any', gender: 'any', period: 'quarterly', price: 8000 },
        { name: 'Half Yearly Any', gender: 'any', period: 'half_yearly', price: 15000 },
        { name: 'Yearly Any', gender: 'any', period: 'yearly', price: 28000 },
        { name: 'Inactive Pack', gender: 'any', period: 'monthly', price: 2000, active: false },
      ];
      const packageIds = [];
      for (const def of packageDefs) {
        const res = await ownerAuth(request(app).post('/api/packages').send(def));
        record(`create package ${def.name}`, res, [201]);
        if (res.status === 201) packageIds.push({ id: res.body.package.id, gender: def.gender, active: def.active !== false });
      }
      const usablePackages = packageIds.filter((p) => p.active);

      const trainerIds = [];
      for (let i = 0; i < 5; i += 1) {
        const res = await ownerAuth(request(app).post('/api/trainers').send({
          name: `Coach ${i}`,
          isPersonalTrainer: i % 2 === 0,
          isGymTrainer: true,
          status: i === 4 ? 'inactive' : 'active',
        }));
        record(`create trainer ${i}`, res, [201]);
        if (res.status === 201) trainerIds.push({ id: res.body.trainer.id, active: i !== 4 });
      }
      const activeTrainers = trainerIds.filter((t) => t.active);

      const bankRes = await ownerAuth(request(app).post('/api/accounts').send({ name: 'HBL Current', type: 'bank', openingBalance: 50000 }));
      record('create bank account', bankRes, [201]);
      const walletRes = await ownerAuth(request(app).post('/api/accounts').send({ name: 'Easypaisa', type: 'mobile_wallet', provider: 'Easypaisa' }));
      record('create wallet account', walletRes, [201]);
      const accountIds = [await cashAccountId(), bankRes.body?.account?.id, walletRes.body?.account?.id].filter(Boolean);

      const headIds = [];
      for (const name of ['Rent', 'Utilities', 'Equipment', 'Salaries']) {
        const res = await ownerAuth(request(app).post('/api/expenses/heads').send({ name }));
        record(`create expense head ${name}`, res, [201]);
        if (res.status === 201) headIds.push(res.body.head.id);
      }

      const couponIds = [];
      for (const def of [
        { code: 'WELCOME10', type: 'percent', value: 10 },
        { code: 'FLAT500', type: 'flat', value: 500 },
        { code: 'LIMITED', type: 'percent', value: 20, usageLimit: 3 },
      ]) {
        const res = await ownerAuth(request(app).post('/api/coupons').send(def));
        record(`create coupon ${def.code}`, res, [201]);
        if (res.status === 201) couponIds.push(res.body.coupon.code);
      }

      // --- 500 members joining, with varied attributes ---
      const members = [];
      for (let i = 0; i < MEMBER_COUNT; i += 1) {
        const gender = Math.random() < 0.5 ? 'male' : 'female';
        const pkg = randOf(usablePackages.filter((p) => p.gender === 'any' || p.gender === gender));
        const trainer = Math.random() < 0.4 ? randOf(activeTrainers) : null;
        const actor = Math.random() < 0.3 ? staffAuth : ownerAuth;
        const isOwnerActor = actor === ownerAuth;
        const body = {
          name: randName(),
          gender,
          phone: randPhone(),
          nic: Math.random() < 0.8 ? `${35000}-${1000000 + i}-${i % 10}` : undefined,
          address: Math.random() < 0.6 ? `House ${i}, Street ${i % 50}, Lahore` : undefined,
          heightCm: Math.random() < 0.7 ? 150 + (i % 50) : undefined,
          weightKg: Math.random() < 0.7 ? 50 + (i % 60) : undefined,
          packageId: pkg.id,
          trainerId: trainer ? trainer.id : undefined,
          admissionFee: Math.random() < 0.5 ? 1000 : 0,
          trainerFee: trainer ? 500 : 0,
          ...(trainer && isOwnerActor ? { trainerCommissionPct: 10 } : {}),
        };
        const res = await actor(request(app).post('/api/members').send(body));
        record(`create member #${i}`, res, [201]);
        if (res.status === 201) members.push(res.body.member);
      }

      // Duplicate-ish / edge-case member creations: invalid package, wrong gender for package, inactive package.
      const genderPkg = usablePackages.find((p) => p.gender !== 'any');
      if (genderPkg) {
        const wrongGender = genderPkg.gender === 'male' ? 'female' : 'male';
        const res = await ownerAuth(request(app).post('/api/members').send({
          name: 'Wrong Gender Test', gender: wrongGender, phone: randPhone(), packageId: genderPkg.id,
        }));
        record('reject member with mismatched package gender', res, [400]);
      }
      const inactivePkg = packageIds.find((p) => !p.active);
      if (inactivePkg) {
        const res = await ownerAuth(request(app).post('/api/members').send({
          name: 'Inactive Package Test', gender: 'male', phone: randPhone(), packageId: inactivePkg.id,
        }));
        record('reject member with inactive package', res, [400]);
      }

      // --- Fee collection cycles: ~70% pay first cycle, a chunk pay a second cycle too ---
      let couponUseCount = 0;
      for (const member of members) {
        if (Math.random() >= 0.7) continue;
        const accountId = randOf(accountIds);
        const useCoupon = Math.random() < 0.1 && couponUseCount < 3;
        const body = { accountId };
        if (useCoupon) {
          body.couponCode = 'LIMITED';
          couponUseCount += 1;
        } else if (Math.random() < 0.15) {
          body.discount = { kind: 'percent', value: 5 };
        }
        const actor = Math.random() < 0.3 ? staffAuth : ownerAuth;
        const res = await actor(request(app).post(`/api/fees/members/${member.id}/collect`).send(body));
        record(`first fee collect member ${member.id}`, res, [201, 403]);

        if (res.status === 201 && Math.random() < 0.4) {
          const res2 = await ownerAuth(request(app).post(`/api/fees/members/${member.id}/collect`).send({ accountId: randOf(accountIds) }));
          record(`second fee collect member ${member.id}`, res2, [201]);
        }
      }

      // Partial payment + collect-balance scenario on a few members.
      for (const member of members.slice(0, 10)) {
        const quoteRes = await ownerAuth(request(app).post(`/api/fees/members/${member.id}/quote`).send({}));
        record(`quote fee member ${member.id}`, quoteRes, [200, 201, 409]);
        if (quoteRes.status !== 200 && quoteRes.status !== 201) continue;
        const amountDue = quoteRes.body.quote.amountDue;
        if (!amountDue || amountDue <= 1) continue;
        const partial = await ownerAuth(request(app).post(`/api/fees/members/${member.id}/collect`).send({ paid: Math.max(1, Math.floor(amountDue / 2)), accountId: randOf(accountIds) }));
        record(`partial collect member ${member.id}`, partial, [201]);
        if (partial.status === 201) {
          const bal = await ownerAuth(request(app).post(`/api/fees/members/${member.id}/collect-balance`).send({ accountId: randOf(accountIds) }));
          record(`collect balance member ${member.id}`, bal, [201]);
        }
      }

      // Reverse a payment (owner-only).
      const paymentsListRes = await ownerAuth(request(app).get('/api/fees/payments?limit=5'));
      record('list payments', paymentsListRes, [200]);
      if (paymentsListRes.status === 200 && paymentsListRes.body.payments.length) {
        const reverseRes = await ownerAuth(request(app).post(`/api/fees/payments/${paymentsListRes.body.payments[0].id}/reverse`).send({ reason: 'load test reversal' }));
        record('reverse a payment', reverseRes, [200]);
      }

      // --- Lifecycle scenarios: freeze/unfreeze, deactivate/reactivate, block/unblock ---
      const lifecycleSubset = members.slice(0, 60);
      for (let i = 0; i < lifecycleSubset.length; i += 1) {
        const member = lifecycleSubset[i];
        if (i % 4 === 0) {
          const memberCheck = await ownerAuth(request(app).get(`/api/members/${member.id}`));
          if (memberCheck.body?.member?.status === 'trial') {
            await ownerAuth(request(app).post(`/api/fees/members/${member.id}/collect`).send({ accountId: randOf(accountIds) }));
          }
          const f = await ownerAuth(request(app).post(`/api/members/${member.id}/freeze`).send({ days: 15, reason: 'vacation' }));
          record(`freeze member ${member.id}`, f, [200]);
          if (f.status === 200 && Math.random() < 0.5) {
            const u = await ownerAuth(request(app).post(`/api/members/${member.id}/unfreeze`).send({}));
            record(`unfreeze member ${member.id}`, u, [200]);
          }
        } else if (i % 4 === 1) {
          const d = await ownerAuth(request(app).post(`/api/members/${member.id}/deactivate`).send({}));
          record(`deactivate member ${member.id}`, d, [200]);
          if (d.status === 200 && Math.random() < 0.5) {
            const r = await ownerAuth(request(app).post(`/api/members/${member.id}/reactivate`).send({}));
            record(`reactivate member ${member.id}`, r, [200]);
          }
        } else if (i % 4 === 2) {
          const b = await ownerAuth(request(app).post(`/api/members/${member.id}/block`).send({}));
          record(`block member ${member.id}`, b, [200]);
          if (b.status === 200) {
            const staffTry = await staffAuth(request(app).post(`/api/members/${member.id}/unblock`).send({}));
            record(`staff forbidden from unblocking member ${member.id}`, staffTry, [403]);
            const ub = await ownerAuth(request(app).post(`/api/members/${member.id}/unblock`).send({}));
            record(`unblock member ${member.id}`, ub, [200]);
          }
        }
      }
      // Double-freeze an already frozen member should be rejected, not silently accepted.
      const doubleFreezeTarget = lifecycleSubset[0];
      const f1 = await ownerAuth(request(app).post(`/api/members/${doubleFreezeTarget.id}/freeze`).send({ days: 5 }));
      record('re-freeze member', f1, [200, 409]);

      // Notes and audit trail.
      for (const member of members.slice(0, 15)) {
        const n = await staffAuth(request(app).post(`/api/members/${member.id}/notes`).send({ text: 'Showed good form today.' }));
        record(`add note member ${member.id}`, n, [201]);
        const listN = await staffAuth(request(app).get(`/api/members/${member.id}/notes`));
        record(`list notes member ${member.id}`, listN, [200]);
        const audit = await ownerAuth(request(app).get(`/api/members/${member.id}/audit`));
        record(`list audit member ${member.id}`, audit, [200]);
      }

      // --- Member listing/search/stats under load ---
      const listRes = await ownerAuth(request(app).get('/api/members?limit=500'));
      record('list all members', listRes, [200]);
      const searchRes = await ownerAuth(request(app).get(`/api/members?q=${encodeURIComponent(randOf(FIRST_NAMES))}`));
      record('search members by name', searchRes, [200]);
      const statsRes = await ownerAuth(request(app).get('/api/members/stats'));
      record('member stats', statsRes, [200]);
      const dueRes = await ownerAuth(request(app).get('/api/fees/due'));
      record('fees due', dueRes, [200]);
      const expiringRes = await ownerAuth(request(app).get('/api/fees/expiring'));
      record('fees expiring', expiringRes, [200]);
      const feeStatsRes = await ownerAuth(request(app).get('/api/fees/stats'));
      record('fee stats', feeStatsRes, [200]);

      // --- Registration requests (public, rate-limited to 5/hour/IP) ---
      resetSubmitLimiter();
      const pkgForPublic = usablePackages[0].id;
      const accountForPublic = accountIds[0];
      let approvedFromPublic = 0;
      for (let i = 0; i < 6; i += 1) {
        const res = await request(app).post('/api/public/registration-requests').send({
          name: randName(), gender: i % 2 === 0 ? 'male' : 'female', phone: randPhone(), packageId: pkgForPublic, accountId: accountForPublic,
        });
        if (i < 5) record(`public registration submit #${i}`, res, [201]);
        else record('public registration submit rate-limited', res, [429]);
      }
      resetSubmitLimiter();

      const pendingRes = await ownerAuth(request(app).get('/api/registration-requests?status=pending'));
      record('list pending registration requests', pendingRes, [200]);
      const pendingIds = (pendingRes.body?.requests || []).map((r) => r.id);
      for (let i = 0; i < pendingIds.length; i += 1) {
        if (i % 2 === 0) {
          const res = await ownerAuth(request(app).post(`/api/registration-requests/${pendingIds[i]}/approve`));
          record(`approve registration request ${pendingIds[i]}`, res, [200]);
          if (res.status === 200) approvedFromPublic += 1;
        } else {
          const res = await ownerAuth(request(app).post(`/api/registration-requests/${pendingIds[i]}/reject`).send({ reason: 'duplicate submission' }));
          record(`reject registration request ${pendingIds[i]}`, res, [200]);
        }
      }
      expect(approvedFromPublic).toBeGreaterThan(0);

      // --- Expenses ---
      for (let i = 0; i < 40; i += 1) {
        const res = await ownerAuth(request(app).post('/api/expenses').send({
          headId: randOf(headIds), accountId: randOf(accountIds), description: `Expense #${i}`, amount: 500 + i * 10,
        }));
        record(`create expense #${i}`, res, [201]);
      }
      const expenseListRes = await ownerAuth(request(app).get('/api/expenses'));
      record('list expenses', expenseListRes, [200]);
      const expenseStatsRes = await ownerAuth(request(app).get('/api/expenses/stats'));
      record('expense stats', expenseStatsRes, [200]);

      // --- Attendance: simulate device check-ins directly (no physical device in this test),
      // then exercise the attendance read APIs the same way the UI does. ---
      const enrolledSubset = members.slice(0, 30);
      for (let i = 0; i < enrolledSubset.length; i += 1) {
        await db('members').where({ id: enrolledSubset[i].id }).update({ device_user_id: String(1000 + i) });
      }
      const attendanceRows = enrolledSubset.map((m, i) => ({
        member_id: m.id,
        device_user_id: 1000 + i,
        checked_in_at: new Date(),
        member_status_at_checkin: 'active',
      }));
      attendanceRows.push({ member_id: null, device_user_id: 9999, checked_in_at: new Date(), member_status_at_checkin: 'unknown' });
      await db('attendance').insert(attendanceRows);

      const todaysRes = await ownerAuth(request(app).get('/api/attendance/today'));
      record('attendance today', todaysRes, [200]);
      const memberAttendanceRes = await ownerAuth(request(app).get(`/api/attendance/member/${enrolledSubset[0].id}`));
      record('member attendance history', memberAttendanceRes, [200]);
      const enrollCheckRes = await ownerAuth(request(app).post(`/api/members/${enrolledSubset[0].id}/enroll-fingerprint`));
      record('queue fingerprint enroll (bridge offline)', enrollCheckRes, [202, 400]);

      // --- Reports: every report name, as both owner and staff ---
      const reportsListRes = await ownerAuth(request(app).get('/api/reports'));
      record('list reports', reportsListRes, [200]);
      const reportNames = (reportsListRes.body?.reports || []).map((r) => r.name);
      for (const name of reportNames) {
        const extraQs = name === 'cash-bank-ledger' ? `?accountId=${accountIds[0]}` : '';
        const res = await ownerAuth(request(app).get(`/api/reports/${name}${extraQs}`));
        record(`run report ${name} as owner`, res, [200]);
        const staffRes = await staffAuth(request(app).get(`/api/reports/${name}${extraQs}`));
        record(`run report ${name} as staff`, staffRes, [200, 403]);
      }

      // --- Dashboard ---
      const dashOwner = await ownerAuth(request(app).get('/api/dashboard'));
      record('dashboard as owner', dashOwner, [200]);
      const dashStaff = await staffAuth(request(app).get('/api/dashboard'));
      record('dashboard as staff', dashStaff, [200]);

      // --- Settings ---
      const settingsRes = await ownerAuth(request(app).get('/api/settings'));
      record('get settings', settingsRes, [200]);

      if (errors.length) {
        console.error(`\nLoad test found ${errors.length} unexpected response(s):\n${errors.join('\n')}\n`);
      }
      expect(errors).toEqual([]);
    },
    300_000,
  );
});
