import express from 'express';
import cors from 'cors';
import { AppError, errorHandler } from './shared/errors.js';

export function createApp() {
  const app = express();
  app.use(cors());
  app.use(express.json());

  app.get('/api/health', (req, res) => res.json({ ok: true }));

  // module routers are mounted above this line

  app.use('/api', (req, res, next) => next(new AppError(404, 'NOT_FOUND', 'Route not found')));
  app.use(errorHandler);
  return app;
}
