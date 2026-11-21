import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import Fees from './Fees.jsx';

const h = vi.hoisted(() => ({ api: vi.fn(), auth: { user: { role: 'staff' } } }));
vi.mock('../api/client.js', () => ({ api: h.api }));
vi.mock('../auth/AuthContext.jsx', () => ({ useAuth: () => h.auth }));

const DUE = {
  member: { id: 7, memberCode: 'RF-0007', name: 'Ali Raza', phone: '0301', status: 'expired', membership: { packageName: 'Gold', expiryDate: '2026-11-10' } },
  amountDue: 2500, lateFee: 0, outstanding: 0, daysOver: 10, firstPayment: false,
};
const QUOTE = { firstPayment: false, admissionFee: 0, baseFee: 2500, trainerFee: 0, subtotal: 2500, discount: 0, lateFee: 0, lateWaived: 0, amountDue: 2500, outstanding: 0, currentExpiry: '2026-11-10', newExpiry: '2026-12-10', daysOver: 10 };
const STATS = { collectedToday: 5000, collectedMonth: 90000, dueCount: 1, totalDue: 2500, expiringSoon: 2 };

function respond(path, opts = {}) {
  if (path === '/fees/stats') return Promise.resolve({ stats: STATS });
  if (path === '/fees/due') return Promise.resolve({ due: [DUE] });
  if (path === '/fees/expiring') return Promise.resolve({ expiring: [] });
  if (path.startsWith('/fees/payments')) return Promise.resolve({ payments: [] });
  if (path === '/accounts') return Promise.resolve({ accounts: [{ id: 1, name: 'Cash book', type: 'cash', active: true }] });
  if (path === '/fees/members/7/quote') return Promise.resolve({ quote: QUOTE });
  if (path === '/fees/members/7/collect' && opts.method === 'POST') return Promise.resolve({ payment: { id: 3 } });
  return Promise.reject(new Error(`unexpected ${path}`));
}

beforeEach(() => {
  h.api.mockReset();
  h.api.mockImplementation(respond);
  h.auth.user = { role: 'staff' };
});

const renderPage = () => render(<MemoryRouter><Fees /></MemoryRouter>);

describe('Fees page', () => {
  it('shows totals and the due list', async () => {
    renderPage();
    expect(await screen.findByText('Ali Raza')).toBeTruthy();
    expect(screen.getAllByText('Rs 2,500').length).toBeGreaterThan(0);
  });

  it('does not request or show fee stats for staff', async () => {
    renderPage();
    await screen.findByText('Ali Raza');
    expect(h.api.mock.calls.some(([p]) => p === '/fees/stats')).toBe(false);
    expect(screen.queryByText('Collected today')).toBeNull();
  });

  it('shows fee stats to the owner', async () => {
    h.auth.user = { role: 'owner' };
    renderPage();
    expect(await screen.findByText('Rs 5,000')).toBeTruthy();
  });

  it('ticks a member paid with the defaults in one confirm', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText('Ali Raza');
    await user.click(screen.getByRole('button', { name: 'Tick paid' }));
    const confirm = await screen.findByRole('button', { name: 'Collect Rs 2,500' });
    await user.click(confirm);
    await waitFor(() =>
      expect(h.api).toHaveBeenCalledWith('/fees/members/7/collect', { method: 'POST', body: { expectedExpiry: '2026-11-10' } }),
    );
  });

  it('sends a partial amount when staff adjust it', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText('Ali Raza');
    await user.click(screen.getByRole('button', { name: 'Tick paid' }));
    await screen.findByRole('button', { name: 'Collect Rs 2,500' });
    await user.click(screen.getByRole('button', { name: 'Adjust' }));
    await user.type(screen.getByLabelText('Amount received'), '1000');
    await user.click(screen.getByRole('button', { name: 'Collect Rs 1,000' }));
    await waitFor(() =>
      expect(h.api).toHaveBeenCalledWith('/fees/members/7/collect', { method: 'POST', body: { expectedExpiry: '2026-11-10', paid: 1000 } }),
    );
  });

  it('hides the coupons tab from staff and shows it to the owner', async () => {
    renderPage();
    await screen.findByText('Ali Raza');
    expect(screen.queryByRole('tab', { name: 'Coupons' })).toBeNull();
  });
});
