import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import Receipt from './Receipt.jsx';

const h = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock('../api/client.js', () => ({ api: h.api }));

const PAYMENT = { id: 5, receiptNo: 'R-00005', paidOn: '2026-11-20', memberName: 'Ali Raza', memberCode: 'RF-0007', amountDue: 2500, paid: 2500, baseFee: 2500, receivedBy: 'Owner', accountName: 'Cash book' };

function show(settings) {
  h.api.mockImplementation((path) => {
    if (path === '/fees/payments/5') return Promise.resolve({ payment: PAYMENT });
    if (path === '/settings') return Promise.resolve({ settings });
    return Promise.reject(new Error(`unexpected ${path}`));
  });
  return render(
    <MemoryRouter initialEntries={['/fees/receipt/5']}>
      <Routes><Route path="/fees/receipt/:id" element={<Receipt />} /></Routes>
    </MemoryRouter>,
  );
}

describe('Receipt gym details', () => {
  it('prints the gym name, address, phone, logo and footer from settings', async () => {
    const { container } = show({ gymName: 'Iron House', gymAddress: 'Main Road', gymPhone: '0300 111', receiptFooter: 'See you soon', gymLogo: 'data:image/png;base64,AAA' });
    expect(await screen.findByRole('heading', { name: 'Iron House' })).toBeTruthy();
    expect(screen.getByText('Main Road')).toBeTruthy();
    expect(screen.getByText('0300 111')).toBeTruthy();
    expect(screen.getByText('See you soon')).toBeTruthy();
    expect(container.querySelector('img.receipt-logo').getAttribute('src')).toContain('data:image/png');
  });

  it('omits the logo and address lines when they are not set', async () => {
    const { container } = show({ gymName: 'Rock Fitness', gymAddress: '', gymPhone: '', receiptFooter: '', gymLogo: '' });
    await screen.findByText('R-00005 · 20 Nov 2026');
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('.receipt-gym')).toBeNull();
  });
});
