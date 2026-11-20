import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Settings from './Settings.jsx';

const h = vi.hoisted(() => ({ api: vi.fn(), auth: { user: { id: 1, role: 'owner' } } }));
vi.mock('../api/client.js', () => ({ api: h.api }));
vi.mock('../auth/AuthContext.jsx', () => ({ useAuth: () => h.auth }));

const SETTINGS = {
  graceDays: 3, trialDays: 3, freezeDaysPerYear: 30, lateFeeFlat: 0, lateFeePerDay: 0, staffDiscountPct: 10,
  gymName: 'Rock Fitness', gymAddress: 'Main Road', gymPhone: '0300', receiptFooter: 'Thanks', gymLogo: '',
};

beforeEach(() => {
  h.api.mockReset();
  h.api.mockImplementation((path, opts = {}) => {
    if (path === '/settings' && opts.method === 'PATCH') return Promise.resolve({ settings: { ...SETTINGS, ...opts.body } });
    if (path === '/settings') return Promise.resolve({ settings: SETTINGS });
    if (path === '/users') return Promise.resolve({ users: [] });
    return Promise.reject(new Error(`unexpected ${path}`));
  });
});

describe('Settings page', () => {
  it('shows the Gym, Rules and Users tabs', async () => {
    render(<Settings />);
    expect(screen.getByRole('tab', { name: 'Gym' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Rules' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Users' })).toBeTruthy();
    expect((await screen.findByLabelText('Gym name')).value).toBe('Rock Fitness');
  });

  it('saves only the gym fields', async () => {
    const user = userEvent.setup();
    render(<Settings />);
    const name = await screen.findByLabelText('Gym name');
    await user.clear(name);
    await user.type(name, 'X');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() =>
      expect(h.api).toHaveBeenCalledWith('/settings', {
        method: 'PATCH',
        body: { gymName: 'X', gymAddress: 'Main Road', gymPhone: '0300', receiptFooter: 'Thanks', gymLogo: '' },
      }),
    );
    expect(await screen.findByText('Saved')).toBeTruthy();
  });

  it('shows an API error', async () => {
    const user = userEvent.setup();
    h.api.mockImplementation((path, opts = {}) => {
      if (opts.method === 'PATCH') return Promise.reject(new Error('Gym name is too long'));
      return Promise.resolve({ settings: SETTINGS });
    });
    render(<Settings />);
    await screen.findByLabelText('Gym name');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    const err = await screen.findByText('Gym name is too long');
    expect(err.className).toContain('error');
  });

  it('sends numbers from the Rules tab and refuses blanks', async () => {
    const user = userEvent.setup();
    render(<Settings />);
    await user.click(screen.getByRole('tab', { name: 'Rules' }));
    const grace = await screen.findByLabelText(/Grace days/);
    expect(grace.type).toBe('number');
    await user.clear(grace);
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('Enter a number')).toBeTruthy();
    expect(h.api.mock.calls.some(([, o]) => o?.method === 'PATCH')).toBe(false);
    await user.type(grace, '5');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() =>
      expect(h.api).toHaveBeenCalledWith('/settings', {
        method: 'PATCH',
        body: { graceDays: 5, trialDays: 3, freezeDaysPerYear: 30, lateFeeFlat: 0, lateFeePerDay: 0, staffDiscountPct: 10 },
      }),
    );
  });

  it('refuses a logo over 100 KB without calling the API', async () => {
    const user = userEvent.setup();
    render(<Settings />);
    const input = await screen.findByLabelText('Logo');
    const big = new File([new Uint8Array(100 * 1024 + 1)], 'logo.png', { type: 'image/png' });
    await user.upload(input, big);
    expect(await screen.findByText('Logo must be under 100 KB')).toBeTruthy();
    expect(h.api.mock.calls.some(([, o]) => o?.method === 'PATCH')).toBe(false);
  });
});
