import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import Reports from './Reports.jsx';
import ReportView from './ReportView.jsx';

const h = vi.hoisted(() => ({ api: vi.fn(), download: vi.fn() }));
vi.mock('../api/client.js', () => ({ api: h.api, download: h.download }));

const LIST = [
  { name: 'daily-sales', title: 'Daily sales', usesRange: true, ownerOnly: true },
  { name: 'dues', title: 'Dues', usesRange: false, ownerOnly: false },
  { name: 'cash-bank-ledger', title: 'Cash and bank ledger', usesRange: true, ownerOnly: true },
];
const SALES = {
  name: 'daily-sales', title: 'Daily sales', params: { from: '2026-11-01', to: '2026-11-20' },
  columns: [{ key: 'date', label: 'Date', type: 'date' }, { key: 'receipts', label: 'Receipts', type: 'int' }, { key: 'collected', label: 'Collected', type: 'money' }],
  rows: [{ date: '2026-11-20', receipts: 3, collected: 7500 }],
  totals: { receipts: 3, collected: 7500 },
};

function respond(path) {
  if (path === '/reports') return Promise.resolve({ reports: LIST });
  if (path.startsWith('/reports/daily-sales')) return Promise.resolve({ report: SALES });
  if (path.startsWith('/reports/dues')) return Promise.resolve({ report: { ...SALES, name: 'dues', title: 'Dues', params: {}, rows: [], totals: null } });
  if (path.startsWith('/reports/cash-bank-ledger')) return Promise.resolve({ report: { ...SALES, name: 'cash-bank-ledger', title: 'Cash and bank ledger' } });
  if (path === '/accounts') return Promise.resolve({ accounts: [{ id: 2, name: 'Meezan', type: 'bank', active: true }] });
  if (path === '/settings') return Promise.resolve({ settings: { gymName: 'Rock Fitness' } });
  return Promise.reject(new Error(`unexpected ${path}`));
}

const at = (path) => render(
  <MemoryRouter initialEntries={[path]}>
    <Routes>
      <Route path="/reports" element={<Reports />} />
      <Route path="/reports/:name" element={<ReportView />} />
    </Routes>
  </MemoryRouter>,
);
const reportCalls = () => h.api.mock.calls.map((c) => c[0]).filter((p) => p.startsWith('/reports/'));

beforeEach(() => {
  h.api.mockReset();
  h.download.mockReset();
  h.api.mockImplementation(respond);
});
afterEach(() => vi.restoreAllMocks());

describe('Reports page', () => {
  it('lists the reports as tiles linking to each report', async () => {
    at('/reports');
    const link = await screen.findByRole('link', { name: 'Daily sales' });
    expect(link.getAttribute('href')).toBe('/reports/daily-sales');
    expect(screen.getByRole('link', { name: 'Dues' })).toBeTruthy();
  });
});

describe('Report view', () => {
  it('renders columns, formatted rows and a totals footer', async () => {
    at('/reports/daily-sales');
    expect(await screen.findByRole('columnheader', { name: 'Collected' })).toBeTruthy();
    expect(screen.getByText('20 Nov 2026')).toBeTruthy();
    const foot = document.querySelector('tfoot');
    expect(foot.textContent).toContain('Rs 7,500');
    expect(reportCalls()[0]).toMatch(/^\/reports\/daily-sales\?from=\d{4}-\d{2}-01&to=\d{4}-\d{2}-\d{2}$/);
  });

  it('re-fetches when the From date changes', async () => {
    const user = userEvent.setup();
    at('/reports/daily-sales');
    await screen.findByRole('columnheader', { name: 'Collected' });
    const before = reportCalls().length;
    const from = screen.getByLabelText('From');
    await user.clear(from);
    await user.type(from, '2026-10-05');
    await waitFor(() => expect(reportCalls().length).toBeGreaterThan(before));
    expect(reportCalls().at(-1)).toContain('from=2026-10-05');
  });

  it('exports Excel and prints', async () => {
    const user = userEvent.setup();
    const print = vi.spyOn(window, 'print').mockImplementation(() => {});
    at('/reports/daily-sales');
    await screen.findByRole('columnheader', { name: 'Collected' });
    await user.click(screen.getByRole('button', { name: 'Export Excel' }));
    expect(h.download).toHaveBeenCalledWith(expect.stringMatching(/^\/reports\/daily-sales\?format=xlsx&from=\d{4}-\d{2}-01&to=\d{4}-\d{2}-\d{2}$/), 'daily-sales.xlsx');
    await user.click(screen.getByRole('button', { name: 'Print' }));
    expect(print).toHaveBeenCalled();
  });

  it('shows an empty message and no date inputs for a report without a range', async () => {
    at('/reports/dues');
    expect(await screen.findByText('No records for this period.')).toBeTruthy();
    expect(screen.queryByLabelText('From')).toBeNull();
    expect(reportCalls()[0]).toBe('/reports/dues');
  });

  it('does not fetch the ledger until an account is chosen', async () => {
    const user = userEvent.setup();
    at('/reports/cash-bank-ledger');
    const select = await screen.findByLabelText('Account');
    await screen.findByRole('option', { name: 'Meezan' });
    expect(reportCalls()).toHaveLength(0);
    await user.selectOptions(select, '2');
    await waitFor(() => expect(reportCalls()).toHaveLength(1));
    expect(reportCalls()[0]).toContain('accountId=2');
  });
});
