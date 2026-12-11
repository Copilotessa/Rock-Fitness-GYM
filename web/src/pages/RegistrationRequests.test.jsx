import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import RegistrationRequests from './RegistrationRequests.jsx';

const h = vi.hoisted(() => ({ api: vi.fn(), fetchBlobUrl: vi.fn(), auth: { user: { role: 'staff' } } }));
vi.mock('../api/client.js', () => ({ api: h.api, fetchBlobUrl: h.fetchBlobUrl }));
vi.mock('../auth/AuthContext.jsx', () => ({ useAuth: () => h.auth }));

beforeEach(() => {
  h.api.mockReset();
  h.fetchBlobUrl.mockReset();
  h.fetchBlobUrl.mockResolvedValue('blob:mock');
  h.api.mockImplementation((path, opts) => {
    if (path === '/registration-requests?status=pending') {
      return Promise.resolve({
        requests: [
          { id: 7, name: 'Jane Visitor', phone: '03001234567', packageName: 'Gold', accountName: 'Main JazzCash', amountDue: 2500, status: 'pending', hasProof: true },
        ],
      });
    }
    if (opts?.method === 'POST') return Promise.resolve({});
    return Promise.reject(new Error(`unexpected call ${path}`));
  });
});

describe('RegistrationRequests page', () => {
  it('lists pending requests', async () => {
    render(<MemoryRouter><RegistrationRequests /></MemoryRouter>);
    expect(await screen.findByText('Jane Visitor')).toBeTruthy();
    expect(screen.getByText('Gold')).toBeTruthy();
    expect(screen.getByRole('button', { name: /view proof/i })).toBeTruthy();
  });

  it('shows a cash-payment note instead of a proof button when there is no proof image', async () => {
    h.api.mockImplementation((path, opts) => {
      if (path === '/registration-requests?status=pending') {
        return Promise.resolve({
          requests: [
            { id: 8, name: 'Cash Payer', phone: '03009999999', packageName: 'Gold', accountName: 'Cash book', amountDue: 2500, status: 'pending', hasProof: false },
          ],
        });
      }
      if (opts?.method === 'POST') return Promise.resolve({});
      return Promise.reject(new Error(`unexpected call ${path}`));
    });
    render(<MemoryRouter><RegistrationRequests /></MemoryRouter>);
    expect(await screen.findByText('Cash Payer')).toBeTruthy();
    expect(screen.getByText(/cash payment — no proof/i)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /view proof/i })).toBeNull();
  });

  it('approves a request', async () => {
    render(<MemoryRouter><RegistrationRequests /></MemoryRouter>);
    await screen.findByText('Jane Visitor');
    await userEvent.click(screen.getByRole('button', { name: /approve/i }));
    await waitFor(() => expect(h.api).toHaveBeenCalledWith('/registration-requests/7/approve', { method: 'POST' }));
  });

  it('rejects a request with a reason', async () => {
    vi.spyOn(window, 'prompt').mockReturnValue('Could not verify payment');
    render(<MemoryRouter><RegistrationRequests /></MemoryRouter>);
    await screen.findByText('Jane Visitor');
    await userEvent.click(screen.getByRole('button', { name: /reject/i }));
    await waitFor(() =>
      expect(h.api).toHaveBeenCalledWith('/registration-requests/7/reject', {
        method: 'POST',
        body: { reason: 'Could not verify payment' },
      }),
    );
  });
});
