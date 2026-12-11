import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import Register from './Register.jsx';

const h = vi.hoisted(() => ({ api: vi.fn(), apiForm: vi.fn() }));
vi.mock('../api/client.js', () => ({ api: h.api, apiForm: h.apiForm }));

beforeEach(() => {
  h.api.mockReset();
  h.apiForm.mockReset();
  h.api.mockImplementation((path) => {
    if (path === '/public/packages') {
      return Promise.resolve({ packages: [{ id: 1, name: 'Gold', period: 'monthly', price: 2500 }] });
    }
    if (path === '/public/accounts') {
      return Promise.resolve({
        accounts: [
          { id: 1, name: 'Main JazzCash', type: 'jazzcash', provider: 'JazzCash', accountNumber: '0300-1234567', active: true },
          { id: 2, name: 'Cash book', type: 'cash', provider: null, accountNumber: null, active: true },
        ],
      });
    }
    return Promise.reject(new Error(`unexpected path ${path}`));
  });
});

describe('Register page', () => {
  it('loads active packages and accounts', async () => {
    render(<MemoryRouter><Register /></MemoryRouter>);
    expect(await screen.findByText('Gold')).toBeTruthy();
  });

  it('submits the form as multipart form data and shows a thank-you message', async () => {
    h.apiForm.mockResolvedValue({ id: 42 });
    render(<MemoryRouter><Register /></MemoryRouter>);

    await screen.findByText('Gold');
    await userEvent.type(screen.getByLabelText(/full name/i), 'Jane Visitor');
    await userEvent.type(screen.getByLabelText(/phone/i), '03001234567');
    await userEvent.click(screen.getByText('Gold'));

    await waitFor(() => expect(screen.getByLabelText(/account/i)).toBeTruthy());
    await userEvent.selectOptions(screen.getByLabelText(/account/i), '1');

    const file = new File(['x'], 'proof.jpg', { type: 'image/jpeg' });
    await userEvent.upload(screen.getByLabelText(/proof/i), file);

    await userEvent.click(screen.getByRole('button', { name: /submit/i }));

    await waitFor(() => expect(h.apiForm).toHaveBeenCalledWith('/public/registration-requests', expect.any(FormData)));
    expect(await screen.findByText(/we'll call you/i)).toBeTruthy();
  });

  it('does not require a proof screenshot when paying with a cash account', async () => {
    h.apiForm.mockResolvedValue({ id: 43 });
    render(<MemoryRouter><Register /></MemoryRouter>);

    await screen.findByText('Gold');
    await userEvent.type(screen.getByLabelText(/full name/i), 'Cash Payer');
    await userEvent.type(screen.getByLabelText(/phone/i), '03009999999');
    await userEvent.click(screen.getByText('Gold'));

    await waitFor(() => expect(screen.getByLabelText(/account/i)).toBeTruthy());
    await userEvent.selectOptions(screen.getByLabelText(/account/i), '2');

    expect(screen.queryByLabelText(/proof screenshot/i)).toBeNull();

    await userEvent.click(screen.getByRole('button', { name: /submit/i }));

    await waitFor(() => expect(h.apiForm).toHaveBeenCalledWith('/public/registration-requests', expect.any(FormData)));
    expect(await screen.findByText(/we'll call you/i)).toBeTruthy();
  });
});
