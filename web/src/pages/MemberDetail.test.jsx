import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route, Link } from 'react-router-dom';
import MemberDetail from './MemberDetail.jsx';

const h = vi.hoisted(() => ({ api: vi.fn(), auth: { user: { role: 'staff' } } }));
vi.mock('../api/client.js', () => ({ api: h.api }));
vi.mock('../auth/AuthContext.jsx', () => ({ useAuth: () => h.auth }));

const base = {
  id: 7, memberCode: 'RF-0007', name: 'Ali Raza', relativeName: null, gender: 'male', phone: '0301',
  nic: null, address: 'Lahore', heightCm: 175, weightKg: 80, status: 'active', lifecycleStatus: 'active',
  blocked: false, joinDate: '2026-10-01',
  membership: {
    id: 1, packageId: 1, packageName: 'Gold', packagePeriod: 'monthly', trainerId: null, trainerName: null,
    admissionFee: 0, monthlyFee: 3000, trainerFee: 0, trainerCommissionPct: 0,
    startDate: '2026-10-01', expiryDate: '2026-12-01', daysLeft: 12,
  },
};
let member;

function respond(path, opts) {
  if (path === '/members/7' && !opts) return Promise.resolve({ member });
  if (path === '/members/7/notes' && !opts) return Promise.resolve({ notes: [{ id: 1, text: 'Knee injury', author: 'staff', createdAt: '2026-11-01' }] });
  if (path === '/members/7/audit') return Promise.resolve({ audit: [{ id: 1, action: 'update', actor: 'owner', createdAt: '2026-11-02' }] });
  if (opts?.method === 'POST' && path.startsWith('/members/7/')) return Promise.resolve({ member });
  return Promise.reject(new Error(path));
}

beforeEach(() => {
  h.api.mockReset();
  h.auth.user = { role: 'staff' };
  member = { ...base };
  h.api.mockImplementation(respond);
});

const renderPage = () =>
  render(
    <MemoryRouter initialEntries={['/members/7']}>
      <Routes><Route path="/members/:id" element={<MemberDetail />} /></Routes>
    </MemoryRouter>,
  );

describe('MemberDetail', () => {
  it('shows the profile header and overview', async () => {
    renderPage();
    expect(await screen.findByRole('heading', { name: 'Ali Raza' })).toBeTruthy();
    expect(screen.getByText('RF-0007')).toBeTruthy();
    expect(screen.getByText('Active')).toBeTruthy();
    expect(screen.getByText('Lahore')).toBeTruthy();
  });

  it('offers freeze and deactivate for an active member, and not block to staff', async () => {
    renderPage();
    await screen.findByRole('heading', { name: 'Ali Raza' });
    expect(screen.getByRole('button', { name: 'Freeze' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Deactivate' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Block' })).toBeNull();
  });

  it('shows block to the owner', async () => {
    h.auth.user = { role: 'owner' };
    renderPage();
    await screen.findByRole('heading', { name: 'Ali Raza' });
    expect(screen.getByRole('button', { name: 'Block' })).toBeTruthy();
  });

  it('freezes with a number of days', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole('heading', { name: 'Ali Raza' });
    await user.click(screen.getByRole('button', { name: 'Freeze' }));
    await user.clear(screen.getByLabelText('Days'));
    await user.type(screen.getByLabelText('Days'), '10');
    await user.click(screen.getByRole('button', { name: 'Freeze member' }));
    await waitFor(() =>
      expect(h.api).toHaveBeenCalledWith('/members/7/freeze', { method: 'POST', body: { days: 10, reason: undefined } }),
    );
  });

  it('offers reactivate for an inactive member', async () => {
    member = { ...base, status: 'inactive', lifecycleStatus: 'inactive' };
    renderPage();
    await screen.findByRole('heading', { name: 'Ali Raza' });
    expect(screen.getByRole('button', { name: 'Reactivate' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Freeze' })).toBeNull();
  });

  it('adds a note on the Notes tab', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole('heading', { name: 'Ali Raza' });
    await user.click(screen.getByRole('tab', { name: 'Notes' }));
    expect(await screen.findByText('Knee injury')).toBeTruthy();
    await user.type(screen.getByLabelText('New note'), 'Prefers mornings');
    await user.click(screen.getByRole('button', { name: 'Add note' }));
    await waitFor(() =>
      expect(h.api).toHaveBeenCalledWith('/members/7/notes', { method: 'POST', body: { text: 'Prefers mornings' } }),
    );
  });

  it('shows the activity trail', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole('heading', { name: 'Ali Raza' });
    await user.click(screen.getByRole('tab', { name: 'Activity' }));
    expect(await screen.findByText('update')).toBeTruthy();
  });

  it('shows an action error inside the freeze dialog', async () => {
    const user = userEvent.setup();
    h.api.mockImplementation((path, opts) =>
      path === '/members/7/freeze' ? Promise.reject(new Error('Owner approval needed')) : respond(path, opts),
    );
    renderPage();
    await screen.findByRole('heading', { name: 'Ali Raza' });
    await user.click(screen.getByRole('button', { name: 'Freeze' }));
    await user.click(screen.getByRole('button', { name: 'Freeze member' }));
    const dialog = screen.getByRole('dialog');
    expect(await within(dialog).findByText('Owner approval needed')).toBeTruthy();
  });

  it('clears the old member while another one loads', async () => {
    const user = userEvent.setup();
    const other = { ...base, id: 8, name: 'Sara Khan' };
    let release;
    h.api.mockImplementation((path, opts) => {
      if (path === '/members/8' && !opts) return new Promise((r) => { release = () => r({ member: other }); });
      return respond(path, opts);
    });
    render(
      <MemoryRouter initialEntries={['/members/7']}>
        <Routes>
          <Route path="/members/:id" element={<><MemberDetail /><Link to="/members/8">next</Link></>} />
        </Routes>
      </MemoryRouter>,
    );
    await screen.findByRole('heading', { name: 'Ali Raza' });
    await user.click(screen.getByRole('link', { name: 'next' }));
    expect(screen.queryByRole('heading', { name: 'Ali Raza' })).toBeNull();
    release();
    expect(await screen.findByRole('heading', { name: 'Sara Khan' })).toBeTruthy();
  });
});
