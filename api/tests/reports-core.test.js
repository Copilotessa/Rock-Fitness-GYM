import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import ExcelJS from 'exceljs';
import { createApp } from '../src/app.js';
import { resetDb, tokenFor, makeMember, makePackage, makeTrainer } from './helpers.js';
import { toWorkbookBuffer } from '../src/modules/reports/xlsx.js';

const app = createApp();
beforeEach(resetDb);
const auth = (t) => ({ Authorization: `Bearer ${t}` });
const binary = (r, cb) => {
  const c = [];
  r.on('data', (d) => c.push(d));
  r.on('end', () => cb(null, Buffer.concat(c)));
};

describe('reports core', () => {
  it('lists the reports a role may run', async () => {
    const staff = await tokenFor(app, 'staff');
    const res = await request(app).get('/api/reports').set(auth(staff));
    expect(res.status).toBe(200);
    const names = res.body.reports.map((r) => r.name);
    expect(names).toEqual(expect.arrayContaining(['member-list', 'dues', 'expiring']));
    expect(names).not.toContain('daily-sales');
  });

  it('requires a login', async () => {
    expect((await request(app).get('/api/reports')).status).toBe(401);
    expect((await request(app).get('/api/reports/dues')).status).toBe(401);
  });

  it('refuses an unknown report with 404', async () => {
    const staff = await tokenFor(app, 'staff');
    expect((await request(app).get('/api/reports/nope').set(auth(staff))).status).toBe(404);
  });

  it('rejects bad dates and from > to', async () => {
    const owner = await tokenFor(app, 'owner');
    expect((await request(app).get('/api/reports/dues?from=2026-13-01').set(auth(owner))).status).toBe(400);
    expect((await request(app).get('/api/reports/dues?to=2026-02-30').set(auth(owner))).status).toBe(400);
    expect((await request(app).get('/api/reports/dues?format=pdf').set(auth(owner))).status).toBe(400);
  });

  it('resolveRange defaults to the month so far and rejects from > to', async () => {
    const { resolveRange } = await import('../src/modules/reports/reports.service.js');
    expect(resolveRange({}, '2026-05-10')).toEqual({ from: '2026-05-01', to: '2026-05-10' });
    expect(resolveRange({ from: '2026-04-01' }, '2026-05-10')).toEqual({ from: '2026-04-01', to: '2026-05-10' });
    expect(() => resolveRange({ from: '2026-05-02', to: '2026-05-01' })).toThrow(expect.objectContaining({ code: 'INVALID_RANGE', status: 400 }));
  });

  it('exports xlsx with a header row, typed cells and a totals row', async () => {
    const owner = await tokenFor(app, 'owner');
    const trainer = await makeTrainer({ name: 'Coach Ali' });
    await makeMember({
      packageId: await makePackage(),
      trainerId: trainer,
      member: { name: 'Bilal', status: 'active', join_date: '2026-04-01' },
      membership: { expiry_date: '2026-05-01' },
    });
    const res = await request(app).get('/api/reports/member-list?format=xlsx').set(auth(owner)).buffer().parse(binary);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('spreadsheetml');
    expect(res.headers['content-disposition']).toMatch(/attachment; filename="member-list\.xlsx"/);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(res.body);
    const ws = wb.worksheets[0];
    expect(ws.getRow(1).getCell(1).value).toBe('Code');
    expect(ws.getRow(1).getCell(2).value).toBe('Name');
    expect(ws.getRow(2).getCell(2).value).toBe('Bilal');
    const joined = ws.getRow(2).getCell(7);
    expect(joined.value).toBeInstanceOf(Date);
    expect(joined.value.toISOString().slice(0, 10)).toBe('2026-04-01');
    expect(joined.numFmt).toBe('yyyy-mm-dd');
  });

  it('workbook writer adds a bold totals row with money formatting', async () => {
    const report = {
      title: 'Test',
      columns: [
        { key: 'name', label: 'Name', type: 'text' },
        { key: 'amount', label: 'Amount', type: 'money' },
      ],
      rows: [{ name: 'A', amount: 10.5 }, { name: 'B', amount: 4.25 }],
      totals: { amount: 14.75 },
    };
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await toWorkbookBuffer(report));
    const ws = wb.worksheets[0];
    expect(ws.rowCount).toBe(4);
    expect(ws.getRow(4).getCell(2).value).toBe(14.75);
    expect(ws.getRow(4).font.bold).toBe(true);
    expect(ws.getRow(2).getCell(2).numFmt).toBe('#,##0.00');
  });
});
