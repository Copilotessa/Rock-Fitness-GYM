import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import Layout from './Layout.jsx';

const h = vi.hoisted(() => ({ auth: { user: { role: 'staff', displayName: 'Desk' }, logout: () => {} } }));
vi.mock('../auth/AuthContext.jsx', () => ({ useAuth: () => h.auth }));

const show = () => render(<MemoryRouter><Layout /></MemoryRouter>);

describe('Layout nav', () => {
  it('hides Accounts and Settings from staff', () => {
    h.auth.user = { role: 'staff', displayName: 'Desk' };
    show();
    expect(screen.queryByText('Accounts')).toBeNull();
    expect(screen.queryByText('Settings')).toBeNull();
    expect(screen.getByText('Fees')).toBeTruthy();
  });

  it('shows Accounts to the owner', () => {
    h.auth.user = { role: 'owner', displayName: 'Boss' };
    show();
    expect(screen.getByText('Accounts')).toBeTruthy();
  });
});
