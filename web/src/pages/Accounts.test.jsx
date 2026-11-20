import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import Accounts from './Accounts.jsx';

const h = vi.hoisted(() => ({ api: vi.fn(), auth: { user: { role: 'staff' } } }));
vi.mock('../api/client.js', () => ({ api: h.api }));
vi.mock('../auth/AuthContext.jsx', () => ({ useAuth: () => h.auth }));

beforeEach(() => {
  h.api.mockReset();
  h.api.mockResolvedValue({
    accounts: [
      { id: 1, name: 'Cash book', type: 'cash', balance: 12500, active: true },
      { id: 2, name: 'HBL Current', type: 'bank', balance: 40000, active: true },
    ],
  });
});

describe('Accounts page', () => {
  it('shows cash in hand and each bank balance', async () => {
    render(<MemoryRouter><Accounts /></MemoryRouter>);
    expect(await screen.findByText('HBL Current')).toBeTruthy();
    expect(screen.getAllByText('Rs 12,500').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Rs 40,000').length).toBeGreaterThan(0);
  });
});
