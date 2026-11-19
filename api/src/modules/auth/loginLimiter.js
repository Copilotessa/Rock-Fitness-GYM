import { AppError } from '../../shared/errors.js';

// In-memory failed-login limiter (single API process is enough for one gym).
const WINDOW_MS = 15 * 60 * 1000;
const MAX_PER_USER = 5;
const MAX_PER_IP = 20;

const failures = new Map();

function current(key) {
  const entry = failures.get(key);
  if (!entry || entry.resetAt <= Date.now()) {
    failures.delete(key);
    return 0;
  }
  return entry.count;
}

function bump(key) {
  const count = current(key);
  const existing = failures.get(key);
  failures.set(key, { count: count + 1, resetAt: existing?.resetAt ?? Date.now() + WINDOW_MS });
}

export function checkLoginAllowed(ip, username) {
  if (current(`ip:${ip}`) >= MAX_PER_IP || current(`user:${username}`) >= MAX_PER_USER) {
    throw new AppError(429, 'TOO_MANY_ATTEMPTS', 'Too many failed logins. Try again in 15 minutes.');
  }
}

export function recordLoginFailure(ip, username) {
  bump(`ip:${ip}`);
  bump(`user:${username}`);
}

export function clearLoginFailures(username) {
  failures.delete(`user:${username}`);
}

export function resetLoginLimiter() {
  failures.clear();
}
