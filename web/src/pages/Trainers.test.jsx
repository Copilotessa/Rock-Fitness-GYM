import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import Trainers from './Trainers.jsx';

const h = vi.hoisted(() => ({ api: vi.fn(), auth: { user: { role: 'owner' } } }));
vi.mock('../api/client.js', () => ({ api: h.api }));
vi.mock('../auth/AuthContext.jsx', () => ({ useAuth: () => h.auth }));

const TRAINERS = [
  { id: 1, name: 'Bilal', phone: '0300', isPersonalTrainer: true, isGymTrainer: false, status: 'active', memberCount: 3, commissionMonth: 4200 },
];

beforeEach(() => {
  h.api.mockReset();
  h.auth.user = { role: 'owner' };
  h.api.mockResolvedValue({ trainers: TRAINERS });
});

describe('Trainers page', () => {
  it('lists trainers with their type and member count', async () => {
    render(<MemoryRouter><Trainers /></MemoryRouter>);
    expect(await screen.findByText('Bilal')).toBeTruthy();
    expect(screen.getByText('Personal')).toBeTruthy();
    expect(screen.getByText('3')).toBeTruthy();
  });

  it('shows the commission figure and a detail link to the owner only', async () => {
    const { unmount } = render(<MemoryRouter><Trainers /></MemoryRouter>);
    expect((await screen.findByRole('link', { name: 'Bilal' })).getAttribute('href')).toBe('/trainers/1');
    expect(screen.getByText('Rs 4,200')).toBeTruthy();
    unmount();
    h.auth.user = { role: 'staff' };
    h.api.mockResolvedValue({ trainers: [{ ...TRAINERS[0], commissionMonth: undefined }] });
    render(<MemoryRouter><Trainers /></MemoryRouter>);
    await screen.findByText('Bilal');
    expect(screen.queryByText(/Commission this month/)).toBeNull();
  });

  it('lets the owner add a trainer', async () => {
    const user = userEvent.setup();
    render(<MemoryRouter><Trainers /></MemoryRouter>);
    await screen.findByText('Bilal');
    await user.click(screen.getByRole('button', { name: 'Add trainer' }));
    await user.type(screen.getByLabelText('Name'), 'Sana');
    h.api.mockResolvedValueOnce({ trainer: { id: 2 } }).mockResolvedValue({ trainers: TRAINERS });
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(h.api).toHaveBeenCalledWith('/trainers', {
        method: 'POST',
        body: { name: 'Sana', phone: null, isPersonalTrainer: false, isGymTrainer: true, status: 'active' },
      }),
    );
  });

  it('hides management controls from staff', async () => {
    h.auth.user = { role: 'staff' };
    render(<MemoryRouter><Trainers /></MemoryRouter>);
    await screen.findByText('Bilal');
    expect(screen.queryByRole('button', { name: 'Add trainer' })).toBeNull();
  });
});
