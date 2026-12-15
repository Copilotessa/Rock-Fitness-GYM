import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import SettingsDevice from './SettingsDevice.jsx';

const h = vi.hoisted(() => ({ api: vi.fn(), auth: { user: { id: 1, role: 'owner' } } }));
vi.mock('../api/client.js', () => ({ api: h.api }));
vi.mock('../auth/AuthContext.jsx', () => ({ useAuth: () => h.auth }));

const SETTINGS = { bridgeApiKey: '', lastBridgeSeenAt: null };

beforeEach(() => {
  h.api.mockReset();
  h.auth.user = { id: 1, role: 'owner' };
  h.api.mockImplementation((path, opts = {}) => {
    if (path === '/settings' && opts.method === 'PATCH') return Promise.resolve({ settings: { ...SETTINGS, ...opts.body } });
    if (path === '/settings') return Promise.resolve({ settings: SETTINGS });
    return Promise.reject(new Error(`unexpected ${path}`));
  });
});

describe('SettingsDevice page', () => {
  it('shows "Never connected" when the bridge has not synced', async () => {
    render(<SettingsDevice />);
    expect(await screen.findByText('Never connected')).toBeTruthy();
  });

  it('shows the bridge as connected when it synced recently', async () => {
    h.api.mockImplementation((path) => {
      if (path === '/settings') return Promise.resolve({ settings: { ...SETTINGS, lastBridgeSeenAt: new Date().toISOString() } });
      return Promise.reject(new Error(`unexpected ${path}`));
    });
    render(<SettingsDevice />);
    expect(await screen.findByText(/Connected \(last seen/)).toBeTruthy();
  });

  it('shows the bridge as offline when it last synced long ago', async () => {
    h.api.mockImplementation((path) => {
      if (path === '/settings') return Promise.resolve({ settings: { ...SETTINGS, lastBridgeSeenAt: '2020-01-01T00:00:00.000Z' } });
      return Promise.reject(new Error(`unexpected ${path}`));
    });
    render(<SettingsDevice />);
    expect(await screen.findByText(/Offline \(last seen/)).toBeTruthy();
  });

  it('lets the owner generate and save a bridge API key', async () => {
    const user = userEvent.setup();
    render(<SettingsDevice />);
    await screen.findByText('Never connected');
    await user.click(screen.getByRole('button', { name: 'Generate' }));
    const input = screen.getByLabelText('Bridge API key');
    expect(input.value).toHaveLength(48);
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() =>
      expect(h.api).toHaveBeenCalledWith('/settings', { method: 'PATCH', body: { bridgeApiKey: input.value } }),
    );
    expect(await screen.findByText('Saved')).toBeTruthy();
  });

  it('hides the bridge API key field from staff', async () => {
    h.auth.user = { id: 2, role: 'staff' };
    render(<SettingsDevice />);
    await screen.findByText('Never connected');
    expect(screen.queryByLabelText('Bridge API key')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Generate' })).toBeNull();
    expect(screen.getByText('Only the gym owner can view or change the bridge API key.')).toBeTruthy();
  });
});
