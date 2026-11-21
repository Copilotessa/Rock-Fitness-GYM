import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { resetDb, makeUser, makeTrainer, loginToken } from './helpers.js';

const app = createApp();
const auth = (t) => ({ Authorization: `Bearer ${t}` });

beforeEach(resetDb);

describe('trainer commission is owner-only', () => {
  it('hides commissionMonth from staff and blocks the commission endpoint', async () => {
    const owner = await makeUser({ username: 'boss', role: 'owner' });
    const staff = await makeUser({ username: 'desk', role: 'staff' });
    const trainerId = await makeTrainer({ name: 'Coach Ali' });
    const ownerToken = await loginToken(app, owner);
    const staffToken = await loginToken(app, staff);

    const staffList = await request(app).get('/api/trainers').set(auth(staffToken));
    expect(staffList.status).toBe(200);
    expect(staffList.body.trainers[0]).not.toHaveProperty('commissionMonth');
    expect((await request(app).get(`/api/trainers/${trainerId}/commission`).set(auth(staffToken))).status).toBe(403);

    const ownerList = await request(app).get('/api/trainers').set(auth(ownerToken));
    expect(ownerList.body.trainers[0]).toHaveProperty('commissionMonth', 0);
    expect((await request(app).get(`/api/trainers/${trainerId}/commission`).set(auth(ownerToken))).status).toBe(200);
  });
});
