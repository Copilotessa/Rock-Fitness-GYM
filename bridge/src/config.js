import 'dotenv/config';

const REQUIRED = ['K50_HOST', 'K50_PORT', 'CLOUD_API_URL', 'BRIDGE_API_KEY'];

for (const key of REQUIRED) {
  if (!process.env[key]) throw new Error(`Missing required env var: ${key}`);
}

export const config = {
  k50Host: process.env.K50_HOST,
  k50Port: Number(process.env.K50_PORT),
  cloudApiUrl: process.env.CLOUD_API_URL.replace(/\/$/, ''),
  bridgeApiKey: process.env.BRIDGE_API_KEY,
  attendancePollMs: 20_000,
  commandPollMs: 7_000,
  // How long the bridge waits, after remotely starting the on-device capture
  // UI, for the member to finish scanning before it reports the enroll
  // command as failed. Polled locally against the device at enrollScanPollMs.
  enrollScanTimeoutMs: 60_000,
  enrollScanPollMs: 2_000,
};
