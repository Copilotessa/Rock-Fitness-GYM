import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import Members from './Members.jsx';

const h = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock('../api/client.js', () => ({ api: h.api }));

const MEMBER = {
  id: 7, memberCode: 'RF-0007', name: 'Ali Raza', phone: '0301', gender: 'male', status: 'grace',
  membership: { packageName: 'Gold', trainerName: 'Bilal', expiryDate: '2026-11-30', daysLeft: 11 },
};
const STATS = { total: 10, trial: 1, active: 6, grace: 1, expired: 1, frozen: 0, inactive: 1, blocked: 0, newThisMonth: 2 };

function respond(path) {
  if (path.startsWith('/members/stats')) return Promise.resolve({ stats: STATS });
  if (path.startsWith('/members')) return Promise.resolve({ members: [MEMBER] });
  if (path === '/packages') return Promise.resolve({ packages: [{ id: 1, name: 'Gold' }] });
  if (path === '/trainers') return Promise.resolve({ trainers: [{ id: 1, name: 'Bilal' }] });
  return Promise.reject(new Error(path));
}

beforeEach(() => {
  h.api.mockReset();
  h.api.mockImplementation(respond);
});

const renderPage = () => render(<MemoryRouter><Members /></MemoryRouter>);

describe('Members page', () => {
  it('shows the stats strip and the member row', async () => {
    renderPage();
    expect(await screen.findByText('Ali Raza')).toBeTruthy();
    expect(screen.getByText('RF-0007')).toBeTruthy();
    expect(within(screen.getByText('Ali Raza').closest('tr')).getByText('Grace')).toBeTruthy();
    expect(screen.getByText('11 days')).toBeTruthy();
    expect(await screen.findByText('Total')).toBeTruthy();
  });

  it('searches by name, phone or code', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText('Ali Raza');
    await user.type(screen.getByPlaceholderText('Search name, phone or code'), 'ali');
    await waitFor(() =>
      expect(h.api.mock.calls.some(([p]) => p.startsWith('/members?') && p.includes('q=ali'))).toBe(true),
    );
  });

  it('filters by status', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText('Ali Raza');
    await user.selectOptions(screen.getByLabelText('Status'), 'expired');
    await waitFor(() =>
      expect(h.api.mock.calls.some(([p]) => p.startsWith('/members?') && p.includes('status=expired'))).toBe(true),
    );
  });

  it('ignores an out-of-order response from an older search', async () => {
    const user = userEvent.setup();
    const slow = { ...MEMBER, id: 1, name: 'Stale Result' };
    const fresh = { ...MEMBER, id: 2, name: 'Fresh Result' };
    let releaseSlow;
    h.api.mockImplementation((path) => {
      if (path === '/members?q=a') return new Promise((r) => { releaseSlow = () => r({ members: [slow] }); });
      if (path === '/members?q=ab') return Promise.resolve({ members: [fresh] });
      return respond(path);
    });
    renderPage();
    const box = screen.getByPlaceholderText('Search name, phone or code');
    await user.type(box, 'a');
    await waitFor(() => expect(h.api).toHaveBeenCalledWith('/members?q=a'));
    await user.type(box, 'b');
    expect(await screen.findByText('Fresh Result')).toBeTruthy();
    releaseSlow();
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByText('Stale Result')).toBeNull();
    expect(screen.getByText('Fresh Result')).toBeTruthy();
  });
});
