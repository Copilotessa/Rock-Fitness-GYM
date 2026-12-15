import { createApp } from './app.js';
import { config } from './config.js';
import { refreshStatuses } from './modules/members/lifecycle.service.js';

const HOUR_MS = 60 * 60 * 1000;

async function refresh() {
  try {
    const changed = await refreshStatuses();
    if (changed) console.log(`Status refresh updated ${changed} member(s)`);
  } catch (err) {
    console.error('Status refresh failed', err);
  }
}

createApp().listen(config.port, () => {
  console.log(`API listening on http://localhost:${config.port}`);
  refresh();
  setInterval(refresh, HOUR_MS);
});
