import { timingSafeEqual } from 'node:crypto';
import { asyncHandler, AppError } from '../../shared/errors.js';
import { getSettings, setSetting } from '../settings/settings.service.js';

function keysMatch(a, b) {
  const bufA = Buffer.from(String(a));
  const bufB = Buffer.from(String(b));
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

export const bridgeAuth = asyncHandler(async (req, res, next) => {
  const key = req.headers['x-bridge-api-key'];
  const settings = await getSettings();
  if (!settings.bridgeApiKey || !key || !keysMatch(key, settings.bridgeApiKey)) {
    throw new AppError(401, 'UNAUTHENTICATED', 'Invalid bridge API key');
  }
  await setSetting('lastBridgeSeenAt', new Date().toISOString());
  next();
});
