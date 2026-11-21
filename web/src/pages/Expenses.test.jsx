import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Expenses from './Expenses.jsx';

const h = vi.hoisted(() => ({ api: vi.fn(), auth: { user: { role: 'owner' } } }));
vi.mock('../api/client.js', () => ({ api: h.api }));
vi.mock('../auth/AuthContext.jsx', () => ({ useAuth: () => h.auth }));

const EXPENSE = { id: 3, headId: 1, headName: 'Rent', accountId: 1, accountName: 'Cash book', date: '2026-11-20', description: 'November rent', amount: 15000, createdBy: 'Staff' };

beforeEach(() => {
  h.api.mockReset();
  h.auth.user = { role: 'owner' };
  h.api.mockImplementation((path, opts = {}) => {
    if (path === '/expenses/stats') return Promise.resolve({ stats: { today: 15000, month: 15000, topHead: 'Rent' } });
    if (path === '/expenses/heads') return Promise.resolve({ heads: [{ id: 1, name: 'Rent' }] });
    if (path === '/accounts') return Promise.resolve({ accounts: [{ id: 1, name: 'Cash book', type: 'cash', active: true }] });
    if (path.startsWith('/expenses?') || path === '/expenses') return Promise.resolve({ expenses: [EXPENSE], total: 15000 });
    if (path === '/expenses/3' && opts.method === 'PATCH') return Promise.resolve({ expense: EXPENSE });
    if (path === '/expenses' && opts.method === 'POST') return Promise.resolve({ expense: EXPENSE });
    return Promise.reject(new Error(`unexpected ${path}`));
  });
});

describe('Expenses page', () => {
  it('lists expenses with the top head', async () => {
    render(<Expenses />);
    expect(await screen.findByText('November rent')).toBeTruthy();
    expect(screen.getAllByText('Rs 15,000').length).toBeGreaterThan(0);
  });

  it('lets the owner edit an expense', async () => {
    const user = userEvent.setup();
    render(<Expenses />);
    await screen.findByText('November rent');
    await user.click(screen.getByRole('button', { name: 'Edit' }));
    const amount = screen.getByLabelText('Amount');
    await user.clear(amount);
    await user.type(amount, '12000');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() =>
      expect(h.api).toHaveBeenCalledWith('/expenses/3', {
        method: 'PATCH',
        body: { headId: 1, accountId: 1, date: '2026-11-20', description: 'November rent', amount: 12000 },
      }),
    );
  });

  it('does not request expense stats for staff', async () => {
    h.auth.user = { role: 'staff' };
    render(<Expenses />);
    await screen.findByText('November rent');
    expect(h.api.mock.calls.some(([p]) => p === '/expenses/stats')).toBe(false);
    expect(screen.queryByText('Spent this month')).toBeNull();
  });

  it('gives staff no edit button but lets them add an expense', async () => {
    h.auth.user = { role: 'staff' };
    const user = userEvent.setup();
    render(<Expenses />);
    await screen.findByText('November rent');
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Add expense' }));
    expect(screen.getByLabelText('Amount')).toBeTruthy();
  });
});
