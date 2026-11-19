import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Packages from './Packages.jsx';

const h = vi.hoisted(() => ({ api: vi.fn(), auth: { user: { role: 'owner' } } }));
vi.mock('../api/client.js', () => ({ api: h.api }));
vi.mock('../auth/AuthContext.jsx', () => ({ useAuth: () => h.auth }));

const PKGS = [
  { id: 1, name: 'Gold', gender: 'any', period: 'monthly', price: 3000, active: true, memberCount: 4 },
];

beforeEach(() => {
  h.api.mockReset();
  h.auth.user = { role: 'owner' };
  h.api.mockResolvedValue({ packages: PKGS });
});

describe('Packages page', () => {
  it('lists packages with member counts', async () => {
    render(<Packages />);
    expect(await screen.findByText('Gold')).toBeTruthy();
    expect(screen.getByText('Rs 3,000')).toBeTruthy();
    expect(screen.getByText('4')).toBeTruthy();
  });

  it('lets the owner add a package', async () => {
    const user = userEvent.setup();
    render(<Packages />);
    await screen.findByText('Gold');
    await user.click(screen.getByRole('button', { name: 'Add package' }));
    await user.type(screen.getByLabelText('Name'), 'Silver');
    await user.type(screen.getByLabelText('Price'), '2000');
    h.api.mockResolvedValueOnce({ package: { id: 2 } }).mockResolvedValue({ packages: PKGS });
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(h.api).toHaveBeenCalledWith('/packages', {
        method: 'POST',
        body: { name: 'Silver', gender: 'any', period: 'monthly', price: 2000, active: true },
      }),
    );
  });

  it('hides management controls from staff', async () => {
    h.auth.user = { role: 'staff' };
    render(<Packages />);
    await screen.findByText('Gold');
    expect(screen.queryByRole('button', { name: 'Add package' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
  });
});
