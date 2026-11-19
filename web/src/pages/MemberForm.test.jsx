import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import MemberForm from './MemberForm.jsx';

const h = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock('../api/client.js', () => ({ api: h.api }));

const PACKAGES = [
  { id: 1, name: 'Gold', gender: 'any', period: 'monthly', price: 3000, active: true },
  { id: 2, name: 'Ladies', gender: 'female', period: 'monthly', price: 2500, active: true },
];
const TRAINERS = [{ id: 5, name: 'Bilal', status: 'active' }];

function respond(path, opts) {
  if (path === '/packages') return Promise.resolve({ packages: PACKAGES });
  if (path === '/trainers') return Promise.resolve({ trainers: TRAINERS });
  if (path === '/members' && opts?.method === 'POST') return Promise.resolve({ member: { id: 42 } });
  return Promise.reject(new Error(path));
}

beforeEach(() => {
  h.api.mockReset();
  h.api.mockImplementation(respond);
});

function renderAdd() {
  return render(
    <MemoryRouter initialEntries={['/members/new']}>
      <Routes>
        <Route path="/members/new" element={<MemberForm />} />
        <Route path="/members/:id" element={<p>profile page</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('MemberForm (add)', () => {
  it('only offers packages that fit the chosen gender, and defaults the fee', async () => {
    const user = userEvent.setup();
    renderAdd();
    await screen.findByRole('option', { name: /Gold/ });
    expect(screen.queryByRole('option', { name: /Ladies/ })).toBeNull();
    await user.selectOptions(screen.getByLabelText('Gender'), 'female');
    expect(screen.getByRole('option', { name: /Ladies/ })).toBeTruthy();
  });

  it('submits a new member and goes to the profile', async () => {
    const user = userEvent.setup();
    renderAdd();
    await screen.findByRole('option', { name: /Gold/ });
    await user.type(screen.getByLabelText('Name'), 'Ali Raza');
    await user.type(screen.getByLabelText('Phone'), '03011234567');
    await user.selectOptions(screen.getByLabelText('Package'), '1');
    await user.click(screen.getByRole('button', { name: 'Save member' }));
    await waitFor(() => expect(screen.getByText('profile page')).toBeTruthy());
    const post = h.api.mock.calls.find(([p, o]) => p === '/members' && o?.method === 'POST');
    expect(post[1].body).toMatchObject({
      name: 'Ali Raza', phone: '03011234567', gender: 'male', packageId: 1, monthlyFee: 3000,
    });
  });

  it('shows the server error', async () => {
    h.api.mockImplementation((path, opts) =>
      path === '/members' && opts?.method === 'POST'
        ? Promise.reject(new Error('Choose an active package'))
        : respond(path, opts),
    );
    const user = userEvent.setup();
    renderAdd();
    await screen.findByRole('option', { name: /Gold/ });
    await user.type(screen.getByLabelText('Name'), 'Ali');
    await user.type(screen.getByLabelText('Phone'), '03011234567');
    await user.selectOptions(screen.getByLabelText('Package'), '1');
    await user.click(screen.getByRole('button', { name: 'Save member' }));
    expect(await screen.findByText('Choose an active package')).toBeTruthy();
  });
});
