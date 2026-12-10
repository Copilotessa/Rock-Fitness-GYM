import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import Accounts from './Accounts.jsx';

const h = vi.hoisted(() => ({ api: vi.fn(), auth: { user: { role: 'staff' } } }));
vi.mock('../api/client.js', () => ({ api: h.api }));
vi.mock('../auth/AuthContext.jsx', () => ({ useAuth: () => h.auth }));

beforeEach(() => {
  h.api.mockReset();
  h.api.mockResolvedValue({
    accounts: [
      { id: 1, name: 'Cash book', type: 'cash', balance: 12500, active: true },
      { id: 2, name: 'HBL Current', type: 'bank', provider: 'HBL', accountNumber: '111', balance: 40000, active: true },
      { id: 3, name: 'Gym JazzCash', type: 'mobile_wallet', provider: 'JazzCash', accountNumber: '0300', balance: 5000, active: true },
      { id: 4, name: 'Plain Bank', type: 'bank', balance: 1000, active: true },
    ],
  });
});

describe('Accounts page', () => {
  it('shows cash in hand and each bank balance', async () => {
    render(<MemoryRouter><Accounts /></MemoryRouter>);
    expect(await screen.findByText('HBL Current')).toBeTruthy();
    expect(screen.getAllByText('Rs 12,500').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Rs 40,000').length).toBeGreaterThan(0);
  });

  it('labels a mobile wallet tile with its provider', async () => {
    render(<MemoryRouter><Accounts /></MemoryRouter>);
    expect(await screen.findByText('JazzCash')).toBeTruthy();
  });

  it('hides the edit action from staff', async () => {
    render(<MemoryRouter><Accounts /></MemoryRouter>);
    await screen.findByText('HBL Current');
    expect(screen.queryByText('Edit')).toBeNull();
  });

  it('shows the owner an edit action that opens a pre-filled form', async () => {
    h.auth.user = { role: 'owner' };
    const { default: userEvent } = await import('@testing-library/user-event');
    render(<MemoryRouter><Accounts /></MemoryRouter>);
    await screen.findByText('HBL Current');
    await userEvent.click(screen.getAllByText('Edit')[0]);
    expect(screen.getByDisplayValue('HBL Current')).toBeTruthy();
    expect(screen.getByDisplayValue('HBL')).toBeTruthy();
    expect(screen.getByDisplayValue('111')).toBeTruthy();
  });

  it('edits a bank account with no provider set without sending blank fields', async () => {
    h.auth.user = { role: 'owner' };
    const { default: userEvent } = await import('@testing-library/user-event');
    render(<MemoryRouter><Accounts /></MemoryRouter>);
    await screen.findByText('Plain Bank');
    await userEvent.click(screen.getAllByText('Edit')[2]);
    const nameInput = screen.getByDisplayValue('Plain Bank');
    await userEvent.clear(nameInput);
    await userEvent.type(nameInput, 'Plain Bank Renamed');
    h.api.mockReset();
    h.api.mockResolvedValue({ accounts: [] });
    await userEvent.click(screen.getByText('Save'));
    expect(h.api).toHaveBeenCalledWith('/accounts/4', expect.objectContaining({
      method: 'PATCH',
      body: expect.objectContaining({ name: 'Plain Bank Renamed', provider: undefined, accountNumber: undefined }),
    }));
  });
});
