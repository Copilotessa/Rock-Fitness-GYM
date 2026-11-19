import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Trainers from './Trainers.jsx';

const h = vi.hoisted(() => ({ api: vi.fn(), auth: { user: { role: 'owner' } } }));
vi.mock('../api/client.js', () => ({ api: h.api }));
vi.mock('../auth/AuthContext.jsx', () => ({ useAuth: () => h.auth }));

const TRAINERS = [
  { id: 1, name: 'Bilal', phone: '0300', isPersonalTrainer: true, isGymTrainer: false, status: 'active', memberCount: 3 },
];

beforeEach(() => {
  h.api.mockReset();
  h.auth.user = { role: 'owner' };
  h.api.mockResolvedValue({ trainers: TRAINERS });
});

describe('Trainers page', () => {
  it('lists trainers with their type and member count', async () => {
    render(<Trainers />);
    expect(await screen.findByText('Bilal')).toBeTruthy();
    expect(screen.getByText('Personal')).toBeTruthy();
    expect(screen.getByText('3')).toBeTruthy();
  });

  it('lets the owner add a trainer', async () => {
    const user = userEvent.setup();
    render(<Trainers />);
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
    render(<Trainers />);
    await screen.findByText('Bilal');
    expect(screen.queryByRole('button', { name: 'Add trainer' })).toBeNull();
  });
});
