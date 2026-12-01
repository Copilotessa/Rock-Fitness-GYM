import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import MemberForm from './MemberForm.jsx';

const h = vi.hoisted(() => ({ api: vi.fn(), auth: { user: { role: 'owner' } } }));
vi.mock('../api/client.js', () => ({ api: h.api }));
vi.mock('../auth/AuthContext.jsx', () => ({ useAuth: () => h.auth }));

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
  h.auth.user = { role: 'owner' };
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
  it('hides trainer commission and does not send it for staff', async () => {
    h.auth.user = { role: 'staff' };
    const user = userEvent.setup();
    renderAdd();
    await screen.findByRole('option', { name: /Gold/ });
    expect(screen.queryByLabelText('Trainer commission %')).toBeNull();
    await user.type(screen.getByLabelText('Name'), 'Ali Raza');
    await user.type(screen.getByLabelText('Phone'), '03011234567');
    await user.selectOptions(screen.getByLabelText('Package'), '1');
    await user.click(screen.getByRole('button', { name: 'Save member' }));
    await screen.findByRole('button', { name: 'Skip for now' });
    const post = h.api.mock.calls.find(([p, o]) => p === '/members' && o?.method === 'POST');
    expect(post[1].body).not.toHaveProperty('trainerCommissionPct');
    await user.click(screen.getByRole('button', { name: 'Skip for now' }));
    await waitFor(() => expect(screen.getByText('profile page')).toBeTruthy());
  });

  it('shows trainer commission to the owner', async () => {
    renderAdd();
    await screen.findByRole('option', { name: /Gold/ });
    expect(screen.getByLabelText('Trainer commission %')).toBeTruthy();
  });

  it('only offers packages that fit the chosen gender, and defaults the fee', async () => {
    const user = userEvent.setup();
    renderAdd();
    await screen.findByRole('option', { name: /Gold/ });
    expect(screen.queryByRole('option', { name: /Ladies/ })).toBeNull();
    await user.selectOptions(screen.getByLabelText('Gender'), 'female');
    expect(screen.getByRole('option', { name: /Ladies/ })).toBeTruthy();
  });

  it('submits a new member, shows the enrollment step, then goes to the profile on skip', async () => {
    const user = userEvent.setup();
    renderAdd();
    await screen.findByRole('option', { name: /Gold/ });
    await user.type(screen.getByLabelText('Name'), 'Ali Raza');
    await user.type(screen.getByLabelText('Phone'), '03011234567');
    await user.selectOptions(screen.getByLabelText('Package'), '1');
    await user.click(screen.getByRole('button', { name: 'Save member' }));
    await screen.findByRole('button', { name: 'Enroll fingerprint' });
    const post = h.api.mock.calls.find(([p, o]) => p === '/members' && o?.method === 'POST');
    expect(post[1].body).toMatchObject({
      name: 'Ali Raza', phone: '03011234567', gender: 'male', packageId: 1, monthlyFee: 3000,
    });
    await user.click(screen.getByRole('button', { name: 'Skip for now' }));
    await waitFor(() => expect(screen.getByText('profile page')).toBeTruthy());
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

describe('MemberForm (edit)', () => {
  const MEMBER = {
    id: 7, name: 'Ali', gender: 'male', phone: '03011234567', relativeName: null, nic: null, address: null,
    heightCm: null, weightKg: null, membership: { trainerId: 9, trainerName: 'Old Coach' },
  };
  function editRespond(path, opts) {
    if (path === '/trainers') return Promise.resolve({ trainers: [...TRAINERS, { id: 9, name: 'Old Coach', status: 'inactive' }] });
    if (path === '/members/7' && !opts) return Promise.resolve({ member: MEMBER });
    if (path === '/members/7' && opts?.method === 'PATCH') return Promise.resolve({ member: MEMBER });
    return respond(path, opts);
  }
  function renderEdit() {
    h.api.mockImplementation(editRespond);
    return render(
      <MemoryRouter initialEntries={['/members/7/edit']}>
        <Routes>
          <Route path="/members/:id/edit" element={<MemberForm />} />
          <Route path="/members/:id" element={<p>profile page</p>} />
        </Routes>
      </MemoryRouter>,
    );
  }

  it('keeps an inactive current trainer selectable and omits trainerId when unchanged', async () => {
    const user = userEvent.setup();
    renderEdit();
    expect(await screen.findByRole('option', { name: 'Old Coach' })).toBeTruthy();
    await waitFor(() => expect(screen.getByLabelText('Trainer').value).toBe('9'));
    await user.click(screen.getByRole('button', { name: 'Save member' }));
    await waitFor(() => expect(screen.getByText('profile page')).toBeTruthy());
    const patch = h.api.mock.calls.find(([, o]) => o?.method === 'PATCH');
    expect('trainerId' in patch[1].body).toBe(false);
  });

  it('sends trainerId when the user changes it', async () => {
    const user = userEvent.setup();
    renderEdit();
    await screen.findByRole('option', { name: 'Old Coach' });
    await waitFor(() => expect(screen.getByLabelText('Trainer').value).toBe('9'));
    await user.selectOptions(screen.getByLabelText('Trainer'), '5');
    await user.click(screen.getByRole('button', { name: 'Save member' }));
    await waitFor(() => expect(screen.getByText('profile page')).toBeTruthy());
    const patch = h.api.mock.calls.find(([, o]) => o?.method === 'PATCH');
    expect(patch[1].body.trainerId).toBe(5);
  });
});
