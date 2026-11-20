import jwt from 'jsonwebtoken';
import { config } from '../../config.js';
import { AppError, asyncHandler } from '../../shared/errors.js';
import { getUserById, publicUser } from './auth.service.js';

export const authenticate = asyncHandler(async (req, res, next) => {
  const [scheme, token] = (req.headers.authorization || '').split(' ');
  if (scheme !== 'Bearer' || !token) {
    throw new AppError(401, 'UNAUTHENTICATED', 'Login required');
  }
  let payload;
  try {
    payload = jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] });
  } catch {
    throw new AppError(401, 'UNAUTHENTICATED', 'Invalid or expired token');
  }
  const user = await getUserById(payload.sub);
  if (!user || user.status !== 'active') {
    throw new AppError(401, 'UNAUTHENTICATED', 'Account unavailable');
  }
  req.user = publicUser(user);
  next();
});

export const requireRole = (...roles) => (req, res, next) => {
  if (!req.user || !roles.includes(req.user.role)) {
    return next(new AppError(403, 'FORBIDDEN', 'You do not have permission'));
  }
  next();
};
