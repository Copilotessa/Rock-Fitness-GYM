import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import App from './App.jsx';

vi.mock('./auth/AuthContext.jsx', () => ({
  useAuth: () => ({ user: { role: 'owner', displayName: 'Owner' }, loading: false, logout: () => {} }),
}));
vi.mock('./api/client.js', () => ({
  api: () => new Promise(() => {}), // never resolves: we only check which page mounts
  tokenStore: { get: () => null, set() {}, clear() {} },
}));

const at = (path) => render(<MemoryRouter initialEntries={[path]}><App /></MemoryRouter>);

describe('App routes', () => {
  it('mounts the packages, trainers and members pages', () => {
    at('/packages');
    expect(screen.getByRole('heading', { name: 'Packages' })).toBeTruthy();
  });
  it('mounts the trainers page', () => {
    at('/trainers');
    expect(screen.getByRole('heading', { name: 'Trainers' })).toBeTruthy();
  });
  it('mounts the add member form', () => {
    at('/members/new');
    expect(screen.getByRole('heading', { name: 'Add member' })).toBeTruthy();
  });
});
