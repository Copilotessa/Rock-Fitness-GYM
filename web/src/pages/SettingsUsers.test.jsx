import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import SettingsUsers from './SettingsUsers.jsx';

const h = vi.hoisted(() => ({ api: vi.fn(), auth: { user: { id: 1, role: 'owner' } } }));
vi.mock('../api/client.js', () => ({ api: h.api }));
vi.mock('../auth/AuthContext.jsx', () => ({ useAuth: () => h.auth }));

const USERS = [
  { id: 1, username: 'owner', displayName: 'The Owner', role: 'owner', status: 'active', lastLoginAt: '2026-11-19T10:00:00.000Z' },
  { id: 2, username: 'sara', displayName: 'Sara Desk', role: 'staff', status: 'active', lastLoginAt: null },
];

const row = (name) => screen.getByText(name).closest('tr');

beforeEach(() => {
  h.api.mockReset();
  h.api.mockImplementation((path, opts = {}) => {
    if (path === '/users' && opts.method === 'POST') return Promise.resolve({ user: { ...USERS[1], id: 3 } });
    if (path === '/users') return Promise.resolve({ users: USERS });
    if (path === '/users/2' && opts.method === 'PATCH') return Promise.resolve({ user: USERS[1] });
    if (path === '/users/2/reset-password') return Promise.resolve(null);
    if (path === '/users/1' && opts.method === 'PATCH') return Promise.reject(Object.assign(new Error('You cannot change your own role or status'), { code: 'SELF_CHANGE' }));
    return Promise.reject(new Error(`unexpected ${path}`));
  });
});
afterEach(() => vi.restoreAllMocks());

describe('SettingsUsers', () => {
  it('lists users with role and status chips', async () => {
    render(<SettingsUsers />);
    await screen.findByText('Sara Desk');
    expect(within(row('Sara Desk')).getByText('Staff')).toBeTruthy();
    expect(within(row('Sara Desk')).getByText('Active')).toBeTruthy();
    expect(within(row('The Owner')).getByText('Owner')).toBeTruthy();
  });

  it('adds a user', async () => {
    const user = userEvent.setup();
    render(<SettingsUsers />);
    await screen.findByText('Sara Desk');
    await user.click(screen.getByRole('button', { name: 'Add user' }));
    await user.type(screen.getByLabelText('Username'), 'newbie');
    await user.type(screen.getByLabelText('Display name'), 'New Person');
    await user.type(screen.getByLabelText(/^Password/), 'longenough1');
    await user.selectOptions(screen.getByLabelText('Role'), 'staff');
    await user.click(screen.getByRole('button', { name: 'Create user' }));
    await waitFor(() =>
      expect(h.api).toHaveBeenCalledWith('/users', {
        method: 'POST',
        body: { username: 'newbie', displayName: 'New Person', password: 'longenough1', role: 'staff' },
      }),
    );
  });

  it('disables another user after a confirm', async () => {
    const user = userEvent.setup();
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<SettingsUsers />);
    await screen.findByText('Sara Desk');
    await user.click(within(row('Sara Desk')).getByRole('button', { name: 'Disable' }));
    expect(confirm).toHaveBeenCalled();
    await waitFor(() => expect(h.api).toHaveBeenCalledWith('/users/2', { method: 'PATCH', body: { status: 'disabled' } }));
  });

  it('does not disable when the confirm is declined', async () => {
    const user = userEvent.setup();
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(<SettingsUsers />);
    await screen.findByText('Sara Desk');
    await user.click(within(row('Sara Desk')).getByRole('button', { name: 'Disable' }));
    expect(h.api.mock.calls.some(([, o]) => o?.method === 'PATCH')).toBe(false);
  });

  it('gives the logged-in user no Disable or role controls', async () => {
    const user = userEvent.setup();
    render(<SettingsUsers />);
    await screen.findByText('Sara Desk');
    const mine = within(row('The Owner'));
    expect(mine.queryByRole('button', { name: 'Disable' })).toBeNull();
    await user.click(mine.getByRole('button', { name: 'Edit' }));
    expect(screen.queryByLabelText('Role')).toBeNull();
  });

  it('resets a password', async () => {
    const user = userEvent.setup();
    render(<SettingsUsers />);
    await screen.findByText('Sara Desk');
    await user.click(within(row('Sara Desk')).getByRole('button', { name: 'Reset password' }));
    await user.type(screen.getByLabelText(/^New password/), 'brandnew123');
    await user.click(screen.getByRole('button', { name: 'Set password' }));
    await waitFor(() =>
      expect(h.api).toHaveBeenCalledWith('/users/2/reset-password', { method: 'POST', body: { password: 'brandnew123' } }),
    );
  });

  it('shows an API error such as LAST_OWNER inline', async () => {
    const user = userEvent.setup();
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    h.api.mockImplementation((path, opts = {}) => {
      if (path === '/users' && !opts.method) return Promise.resolve({ users: USERS });
      return Promise.reject(Object.assign(new Error('The last active owner cannot be disabled'), { code: 'LAST_OWNER' }));
    });
    render(<SettingsUsers />);
    await screen.findByText('Sara Desk');
    await user.click(within(row('Sara Desk')).getByRole('button', { name: 'Disable' }));
    const err = await screen.findByText('The last active owner cannot be disabled');
    expect(err.className).toContain('error');
  });
});
