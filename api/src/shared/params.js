import { AppError } from './errors.js';

/** Read and validate the numeric :id route parameter. */
export function idParam(req) {
  const n = Number(req.params.id);
  if (!Number.isInteger(n) || n < 1) throw new AppError(400, 'BAD_ID', 'Invalid id');
  return n;
}
