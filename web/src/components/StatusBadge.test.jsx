import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import StatusBadge from './StatusBadge.jsx';
import { money, shortDate } from '../lib/format.js';

describe('StatusBadge', () => {
  it('renders the status with a matching class', () => {
    render(<StatusBadge status="grace" />);
    const el = screen.getByText('Grace');
    expect(el.className).toContain('badge-grace');
  });
  it('labels blocked members', () => {
    render(<StatusBadge status="blocked" />);
    expect(screen.getByText('Blocked').className).toContain('badge-blocked');
  });
});

describe('format', () => {
  it('formats money and dates', () => {
    expect(money(1500)).toBe('Rs 1,500');
    expect(shortDate('2026-12-05')).toBe('5 Dec 2026');
    expect(shortDate(null)).toBe('—');
  });
});
