import { config } from './config.js';

async function request(path, options = {}) {
  const res = await fetch(`${config.cloudApiUrl}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      'x-bridge-api-key': config.bridgeApiKey,
      ...options.headers,
    },
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`Cloud API request to ${path} failed: ${res.status} ${body}`);
  }
  return res.json();
}

export async function postAttendance(records) {
  return request('/attendance/sync', { method: 'POST', body: JSON.stringify({ records }) });
}

export async function getPendingCommands() {
  const { commands } = await request('/device-commands/pending');
  return commands;
}

export async function postCommandResult(commandId, result) {
  return request(`/device-commands/${commandId}/result`, { method: 'POST', body: JSON.stringify(result) });
}
