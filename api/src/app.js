import express from 'express';
import cors from 'cors';
import { AppError, errorHandler } from './shared/errors.js';
import authRoutes from './modules/auth/auth.routes.js';
import usersRoutes from './modules/auth/users.routes.js';
import membersRoutes from './modules/members/members.routes.js';
import trainersRoutes from './modules/trainers/trainers.routes.js';
import packagesRoutes from './modules/packages/packages.routes.js';
import accountsRoutes from './modules/accounts/accounts.routes.js';
import couponsRoutes from './modules/fees/coupons.routes.js';
import feesRoutes from './modules/fees/fees.routes.js';
import expensesRoutes from './modules/expenses/expenses.routes.js';
import settingsRoutes from './modules/settings/settings.routes.js';
import reportsRoutes from './modules/reports/reports.routes.js';
import dashboardRoutes from './modules/dashboard/dashboard.routes.js';
import attendanceRoutes from './modules/attendance/attendance.routes.js';
import deviceCommandsRoutes from './modules/attendance/deviceCommands.routes.js';
import registrationPublicRoutes from './modules/registration/registration.public.routes.js';
import registrationStaffRoutes from './modules/registration/registration.staff.routes.js';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  // Requests arrive via Vercel's edge then Render's own load balancer (2 hops)
  // before reaching this process; trusting them lets req.ip resolve to the
  // real client IP instead of collapsing every request onto one proxy IP.
  const parsedHops = Number.parseInt(process.env.TRUST_PROXY_HOPS, 10);
  app.set('trust proxy', Number.isInteger(parsedHops) && parsedHops >= 0 ? parsedHops : 2);
  // CORS_ORIGIN: comma-separated allowed origins; unset allows any (dev only).
  const corsOrigins = process.env.CORS_ORIGIN?.split(',').map((s) => s.trim()).filter(Boolean);
  app.use(cors(corsOrigins?.length ? { origin: corsOrigins } : undefined));
  app.use(express.json({ limit: '300kb' }));

  app.get('/api/health', (req, res) => res.json({ ok: true }));

  app.use('/api/auth', authRoutes);
  app.use('/api/users', usersRoutes);
  app.use('/api/packages', packagesRoutes);
  app.use('/api/trainers', trainersRoutes);
  app.use('/api/members', membersRoutes);
  app.use('/api/accounts', accountsRoutes);
  app.use('/api/coupons', couponsRoutes);
  app.use('/api/fees', feesRoutes);
  app.use('/api/expenses', expensesRoutes);
  app.use('/api/settings', settingsRoutes);
  app.use('/api/reports', reportsRoutes);
  app.use('/api/dashboard', dashboardRoutes);
  app.use('/api/attendance', attendanceRoutes);
  app.use('/api/device-commands', deviceCommandsRoutes);
  app.use('/api/public', registrationPublicRoutes);
  app.use('/api/registration-requests', registrationStaffRoutes);
  // module routers are mounted above this line

  app.use('/api', (req, res, next) => next(new AppError(404, 'NOT_FOUND', 'Route not found')));
  app.use(errorHandler);
  return app;
}
