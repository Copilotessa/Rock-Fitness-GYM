import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import Dashboard from './Dashboard.jsx';

const h = vi.hoisted(() => ({ api: null }));
vi.mock('../api/client.js', () => ({ api: (...args) => h.api(...args) }));

const STAFF = {
  today: { collected: 7500, receipts: 3, newMembers: 2 },
  members: { active: 40, expiringSoon: 5, dueCount: 4, totalDue: 9000 },
  recentPayments: [{ id: 9, receiptNo: 'R-00009', paidOn: '2026-11-20', memberId: 1, memberName: 'Ali Raza', paid: 2500 }],
};
const OWNER = { ...STAFF, money: { cashInHand: 120000, inBanks: 80000, expensesToday: 1500, monthCollected: 90000, monthExpenses: 20000, monthNet: 70000 } };

const show = () => render(<MemoryRouter><Dashboard /></MemoryRouter>);
beforeEach(() => { h.api = vi.fn(); });

describe('Dashboard', () => {
  it('shows four figures and no balances for staff', async () => {
    h.api.mockResolvedValue(STAFF);
    show();
    expect(await screen.findByText('Collected today')).toBeTruthy();
    for (const l of ['New members', 'Due now', 'Expiring soon']) expect(screen.getByText(l)).toBeTruthy();
    expect(screen.queryByText('Cash in hand')).toBeNull();
    expect(screen.queryByText('Net this month')).toBeNull();
  });

  it('adds the money figures for the owner', async () => {
    h.api.mockResolvedValue(OWNER);
    show();
    expect(await screen.findByText('Cash in hand')).toBeTruthy();
    expect(screen.getByText('Rs 120,000')).toBeTruthy();
    for (const l of ['In banks', 'Spent today', 'Net this month', 'Collected today']) expect(screen.getByText(l)).toBeTruthy();
  });

  it('links recent payments to their receipt and offers quick links', async () => {
    h.api.mockResolvedValue(STAFF);
    show();
    const link = await screen.findByRole('link', { name: 'R-00009' });
    expect(link.getAttribute('href')).toBe('/fees/receipt/9');
    expect(screen.getByRole('link', { name: 'Add member' }).getAttribute('href')).toBe('/members/new');
    expect(screen.getByRole('link', { name: 'Collect fees' }).getAttribute('href')).toBe('/fees');
    expect(screen.getByRole('link', { name: 'Add expense' }).getAttribute('href')).toBe('/expenses');
  });

  it('shows an error', async () => {
    h.api = () => Promise.reject(new Error('boom')); // a plain function: vi.fn() would also observe the rejection
    show();
    expect((await screen.findByText('boom')).className).toBe('error');
  });
});
