import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { FeesTab } from './memberTabs.jsx';

const h = vi.hoisted(() => ({ api: vi.fn(), auth: { user: { role: 'owner' } } }));
vi.mock('../api/client.js', () => ({ api: h.api }));
vi.mock('../auth/AuthContext.jsx', () => ({ useAuth: () => h.auth }));

const PAYMENT = {
  id: 4, receiptNo: 'R-00004', paidOn: '2026-11-20', amountDue: 2500, paid: 1000, balance: 1500,
  reversed: false, kind: 'cycle', accountName: 'Cash book',
};

beforeEach(() => {
  h.api.mockReset();
  h.auth.user = { role: 'owner' };
  h.api.mockImplementation((path, opts = {}) => {
    if (path === '/fees/members/7') return Promise.resolve({ outstanding: 1500, payments: [PAYMENT] });
    if (path === '/fees/payments/4/reverse' && opts.method === 'POST') return Promise.resolve({ payment: { ...PAYMENT, reversed: true } });
    return Promise.reject(new Error(`unexpected ${path}`));
  });
});

const renderTab = (onChanged = vi.fn()) =>
  render(<MemoryRouter><FeesTab memberId="7" memberName="Ali Raza" onChanged={onChanged} /></MemoryRouter>);

describe('Member Fees tab', () => {
  it('shows the outstanding balance and the payment history', async () => {
    renderTab();
    expect(await screen.findByText('R-00004')).toBeTruthy();
    expect(screen.getByText(/Rs 1,500 owed/)).toBeTruthy();
  });

  it('lets the owner reverse a payment with a reason and refreshes the member', async () => {
    const user = userEvent.setup();
    const onChanged = vi.fn();
    vi.spyOn(window, 'prompt').mockReturnValue('Wrong member');
    renderTab(onChanged);
    await screen.findByText('R-00004');
    await user.click(screen.getByRole('button', { name: 'Reverse' }));
    await waitFor(() =>
      expect(h.api).toHaveBeenCalledWith('/fees/payments/4/reverse', { method: 'POST', body: { reason: 'Wrong member' } }),
    );
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
  });

  it('hides Reverse from staff', async () => {
    h.auth.user = { role: 'staff' };
    renderTab();
    await screen.findByText('R-00004');
    expect(screen.queryByRole('button', { name: 'Reverse' })).toBeNull();
  });
});
