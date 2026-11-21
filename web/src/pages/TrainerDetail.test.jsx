import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import TrainerDetail from './TrainerDetail.jsx';

const h = vi.hoisted(() => ({ api: vi.fn(), auth: { user: { role: 'owner' } } }));
vi.mock('../api/client.js', () => ({ api: h.api }));
vi.mock('../auth/AuthContext.jsx', () => ({ useAuth: () => h.auth }));

const TRAINER = { id: 4, name: 'Bilal', phone: '0300', isPersonalTrainer: true, isGymTrainer: false, status: 'active' };
const COMMISSION = {
  trainer: TRAINER,
  total: 450,
  payments: [{ id: 11, receiptNo: 'R-00011', paidOn: '2026-11-18', memberId: 7, memberName: 'Ali Raza', kind: 'cycle', paid: 4500, commission: 450 }],
  members: [{ id: 7, name: 'Ali Raza', code: 'RF-0007', status: 'active' }],
};

const show = () => render(
  <MemoryRouter initialEntries={['/trainers/4']}>
    <Routes><Route path="/trainers/:id" element={<TrainerDetail />} /></Routes>
  </MemoryRouter>,
);
const paths = () => h.api.mock.calls.map((c) => c[0]);

beforeEach(() => {
  h.api.mockReset();
  h.auth.user = { role: 'owner' };
  h.api.mockImplementation((path) => {
    if (path.startsWith('/trainers/4/commission')) return Promise.resolve(COMMISSION);
    if (path === '/trainers/4') return Promise.resolve({ trainer: TRAINER });
    if (path.startsWith('/members?')) return Promise.resolve({ members: [{ id: 7, name: 'Ali Raza', memberCode: 'RF-0007', status: 'active' }] });
    return Promise.reject(new Error(`unexpected ${path}`));
  });
});

describe('TrainerDetail', () => {
  it('shows members and the commission history to the owner', async () => {
    show();
    expect(await screen.findByRole('heading', { name: 'Bilal' })).toBeTruthy();
    expect(screen.getByText('RF-0007')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'R-00011' })).toBeTruthy();
    expect(screen.getAllByText('Rs 450').length).toBeGreaterThan(0);
    expect(screen.getByText('Commission history')).toBeTruthy();
  });

  it('re-fetches commission when the range changes', async () => {
    const user = userEvent.setup();
    show();
    await screen.findByText('R-00011');
    const from = screen.getByLabelText('From');
    await user.clear(from);
    await user.type(from, '2026-10-01');
    await waitFor(() => expect(paths().at(-1)).toContain('from=2026-10-01'));
  });

  it('shows staff only the profile and members and never asks for commission', async () => {
    h.auth.user = { role: 'staff' };
    show();
    expect(await screen.findByText('RF-0007')).toBeTruthy();
    expect(screen.queryByText('Commission history')).toBeNull();
    expect(paths().some((p) => p.includes('commission'))).toBe(false);
  });
});
