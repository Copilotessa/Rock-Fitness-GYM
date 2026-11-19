import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { resetDb, tokenFor, makeMember } from './helpers.js';

const app = createApp();
beforeEach(resetDb);

const auth = (t) => ({ Authorization: `Bearer ${t}` });

describe('member notes and audit trail', () => {
  it('adds notes newest first with the author name', async () => {
    const t = await tokenFor(app, 'staff');
    const id = await makeMember();
    await request(app).post(`/api/members/${id}/notes`).set(auth(t)).send({ text: 'First' });
    const res = await request(app).post(`/api/members/${id}/notes`).set(auth(t)).send({ text: 'Second' });
    expect(res.status).toBe(201);
    expect(res.body.notes.map((n) => n.text)).toEqual(['Second', 'First']);
    expect(res.body.notes[0].author).toBe('staff');

    const list = await request(app).get(`/api/members/${id}/notes`).set(auth(t));
    expect(list.body.notes).toHaveLength(2);
  });

  it('rejects an empty note and a note on a missing member', async () => {
    const t = await tokenFor(app, 'staff');
    const id = await makeMember();
    expect((await request(app).post(`/api/members/${id}/notes`).set(auth(t)).send({ text: ' ' })).status).toBe(400);
    expect((await request(app).post('/api/members/9999/notes').set(auth(t)).send({ text: 'x' })).status).toBe(404);
  });

  it('shows the audit trail for a member, newest first', async () => {
    const t = await tokenFor(app, 'staff');
    const id = await makeMember({ member: { status: 'active' } });
    await request(app).post(`/api/members/${id}/deactivate`).set(auth(t));
    await request(app).post(`/api/members/${id}/reactivate`).set(auth(t));
    const res = await request(app).get(`/api/members/${id}/audit`).set(auth(t));
    expect(res.status).toBe(200);
    expect(res.body.audit.map((a) => a.action)).toEqual(['reactivate', 'deactivate']);
    expect(res.body.audit[0].actor).toBe('staff');
  });
});
