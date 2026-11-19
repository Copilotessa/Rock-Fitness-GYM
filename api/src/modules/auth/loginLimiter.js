import { AppError } from '../../shared/errors.js';

// In-memory failed-login limiter (a single API process is enough for one gym).
// An attempt is reserved BEFORE the password check (so parallel requests cannot
// slip past the limit) and released again on success.
const WINDOW_MS = 15 * 60 * 1000;
const MAX_PER_PAIR = 5; // one IP guessing one account
const MAX_PER_USER = 50; // all IPs together guessing one account (bounds distributed guessing)
const MAX_PER_IP = 20; // one IP spraying many accounts
const SWEEP_AT = 5000;
const HARD_CAP = 10000;

const counters = new Map();

function sweep() {
  const now = Date.now();
  for (const [key, entry] of counters) {
    if (entry.resetAt <= now) counters.delete(key);
  }
}

// Group IPv6 clients by /64 (one household can own a whole /64) and unwrap IPv4-mapped addresses.
function normalizeIp(ip = '') {
  if (ip.startsWith('::ffff:') && ip.includes('.')) return ip.slice(7);
  if (ip.includes(':')) return `${ip.split(':').slice(0, 4).join(':')}::/64`;
  return ip;
}

function count(key) {
  const entry = counters.get(key);
  if (!entry) return 0;
  if (entry.resetAt <= Date.now()) {
    counters.delete(key);
    return 0;
  }
  return entry.count;
}

function bump(key, by) {
  const entry = counters.get(key);
  if (!entry || entry.resetAt <= Date.now()) {
    if (by > 0) counters.set(key, { count: by, resetAt: Date.now() + WINDOW_MS });
    return;
  }
  entry.count += by;
  if (entry.count <= 0) counters.delete(key);
}

/**
 * userKey must identify the account canonically (e.g. its id), not the typed text.
 * Throws 429 when over a limit; otherwise counts the attempt and returns a ticket.
 */
export function reserveLoginAttempt(rawIp, userKey) {
  const ip = normalizeIp(rawIp);
  const keys = { ip: `ip:${ip}`, pair: `pair:${ip}|${userKey}`, user: `user:${userKey}` };
  if (
    count(keys.ip) >= MAX_PER_IP ||
    count(keys.pair) >= MAX_PER_PAIR ||
    count(keys.user) >= MAX_PER_USER
  ) {
    throw new AppError(429, 'TOO_MANY_ATTEMPTS', 'Too many failed logins. Try again in 15 minutes.');
  }
  if (counters.size > SWEEP_AT) sweep();
  // Never evict live counters. If the table is full of unexpired entries, fail closed.
  if (counters.size >= HARD_CAP) {
    throw new AppError(429, 'TOO_MANY_ATTEMPTS', 'Too many failed logins. Try again in 15 minutes.');
  }
  bump(keys.ip, 1);
  bump(keys.pair, 1);
  bump(keys.user, 1);
  return keys;
}

/** Call after a successful login (or a non-credential error): undo the reservation. */
export function releaseLoginAttempt(keys) {
  bump(keys.ip, -1);
  bump(keys.user, -1);
  counters.delete(keys.pair);
}

export function resetLoginLimiter() {
  counters.clear();
}
