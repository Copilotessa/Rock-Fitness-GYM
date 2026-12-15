import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../src/config.js', () => ({
  config: { cloudApiUrl: 'https://example.com/api', bridgeApiKey: 'secret-key' },
}));

const { postAttendance, getPendingCommands, postCommandResult } = await import('../src/cloudClient.js');

const originalFetch = global.fetch;

beforeEach(() => {
  global.fetch = vi.fn();
});

afterEach(() => {
  global.fetch = originalFetch;
});

describe('postAttendance', () => {
  it('POSTs records with the bridge api key header', async () => {
    global.fetch.mockResolvedValue({ ok: true, json: async () => ({ ok: true }) });
    await postAttendance([{ deviceUserId: '7', recordTime: '2026-12-01T09:00:00' }]);
    expect(global.fetch).toHaveBeenCalledWith(
      'https://example.com/api/attendance/sync',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({ 'x-bridge-api-key': 'secret-key', 'Content-Type': 'application/json' }),
      }),
    );
  });

  it('throws on a non-ok response', async () => {
    global.fetch.mockResolvedValue({ ok: false, status: 401, text: async () => 'Unauthorized' });
    await expect(postAttendance([])).rejects.toThrow(/401/);
  });
});

describe('getPendingCommands', () => {
  it('GETs the pending commands list', async () => {
    global.fetch.mockResolvedValue({ ok: true, json: async () => ({ commands: [{ id: 1 }] }) });
    const commands = await getPendingCommands();
    expect(commands).toEqual([{ id: 1 }]);
    expect(global.fetch).toHaveBeenCalledWith(
      'https://example.com/api/device-commands/pending',
      expect.objectContaining({ headers: expect.objectContaining({ 'x-bridge-api-key': 'secret-key' }) }),
    );
  });
});

describe('postCommandResult', () => {
  it('POSTs the result for a command id', async () => {
    global.fetch.mockResolvedValue({ ok: true, json: async () => ({ ok: true }) });
    await postCommandResult(5, { status: 'done' });
    expect(global.fetch).toHaveBeenCalledWith(
      'https://example.com/api/device-commands/5/result',
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ status: 'done' }) }),
    );
  });
});
