import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const REQUIRED = ['K50_HOST', 'K50_PORT', 'CLOUD_API_URL', 'BRIDGE_API_KEY'];
const saved = {};

beforeEach(() => {
  for (const key of REQUIRED) { saved[key] = process.env[key]; }
  // Force a fresh evaluation of config.js's top-level env validation for
  // each test; it has no other internal state.
  vi.resetModules();
});

afterEach(() => {
  for (const key of REQUIRED) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
});

describe('bridge config', () => {
  it('throws if a required env var is missing', async () => {
    for (const key of REQUIRED) delete process.env[key];
    process.env.K50_HOST = '192.168.1.201';
    process.env.K50_PORT = '4370';
    process.env.CLOUD_API_URL = 'https://example.com/api';
    // BRIDGE_API_KEY intentionally left unset
    await expect(import('../src/config.js')).rejects.toThrow(/BRIDGE_API_KEY/);
  });

  it('loads valid config', async () => {
    process.env.K50_HOST = '192.168.1.201';
    process.env.K50_PORT = '4370';
    process.env.CLOUD_API_URL = 'https://example.com/api';
    process.env.BRIDGE_API_KEY = 'secret';
    const { config } = await import('../src/config.js');
    expect(config.k50Host).toBe('192.168.1.201');
    expect(config.k50Port).toBe(4370);
    expect(config.cloudApiUrl).toBe('https://example.com/api');
    expect(config.bridgeApiKey).toBe('secret');
    expect(config.attendancePollMs).toBe(20_000);
    expect(config.commandPollMs).toBe(7_000);
    expect(config.enrollScanTimeoutMs).toBe(60_000);
    expect(config.enrollScanPollMs).toBe(2_000);
  });
});
