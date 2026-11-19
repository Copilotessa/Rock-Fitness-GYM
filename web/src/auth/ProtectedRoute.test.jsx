import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import ProtectedRoute from './ProtectedRoute.jsx';

const state = vi.hoisted(() => ({ auth: { user: null, loading: false } }));
vi.mock('./AuthContext.jsx', () => ({ useAuth: () => state.auth }));

function setup(roles) {
  return render(
    <MemoryRouter initialEntries={['/secret']}>
      <Routes>
        <Route path="/login" element={<p>login page</p>} />
        <Route path="/" element={<p>home page</p>} />
        <Route
          path="/secret"
          element={
            <ProtectedRoute roles={roles}>
              <p>secret content</p>
            </ProtectedRoute>
          }
        />
      </Routes>
    </MemoryRouter>,
  );
}

describe('ProtectedRoute', () => {
  it('redirects to /login when there is no user', () => {
    state.auth = { user: null, loading: false };
    setup();
    expect(screen.getByText('login page')).toBeTruthy();
  });

  it('shows a loading state while the session is being restored', () => {
    state.auth = { user: null, loading: true };
    setup();
    expect(screen.getByText('Loading…')).toBeTruthy();
  });

  it('renders children for a logged-in user', () => {
    state.auth = { user: { role: 'staff' }, loading: false };
    setup();
    expect(screen.getByText('secret content')).toBeTruthy();
  });

  it('redirects home when the role is not allowed', () => {
    state.auth = { user: { role: 'staff' }, loading: false };
    setup(['owner']);
    expect(screen.getByText('home page')).toBeTruthy();
  });

  it('allows the owner on an owner-only route', () => {
    state.auth = { user: { role: 'owner' }, loading: false };
    setup(['owner']);
    expect(screen.getByText('secret content')).toBeTruthy();
  });
});
