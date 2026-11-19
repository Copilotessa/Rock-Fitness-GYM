# Rock Fitness Plan 1: Foundation and Auth Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A running monorepo with an Express + MySQL API (consistent errors, JWT login, owner/staff roles, audit log) and a React app with the Rock Fitness yellow/black theme, login screen and navigation shell.

**Architecture:** npm-workspaces monorepo (`api/`, `web/`). API is a modular monolith; this plan creates the `auth` and `audit` modules and the shared error layer. Web uses Vite + React Router; all later pages plug into the layout shell built here.

**Tech Stack:** Node 20+, Express 4, Knex + mysql2, zod, bcryptjs, jsonwebtoken, Vitest + Supertest (API), React 18, React Router 6, Vite, Vitest + Testing Library (web).

**Spec:** `docs/superpowers/specs/2026-11-19-rock-fitness-gym-webapp-design.md`

## Plan series (one plan per independent subsystem)

1. **Plan 1 (this file):** foundation, auth, roles, audit log, theme, layout shell.
2. Plan 2: members, packages, trainers, membership lifecycle (statuses, freeze, renew, grace, discounts/coupons), member profile pages.
3. Plan 3: accounts, ledger, fees (collect, partial, waive, reverse, quick fee tick), expenses.
4. Plan 4: dashboard, reports, settings (lifecycle rules, staff user management UI, receipt format).

## Prerequisites (do once, outside the plan)

- Node.js 20+ and npm
- MySQL 8 running locally
- Create the two databases:

```powershell
mysql -u root -p -e "CREATE DATABASE rock_fitness; CREATE DATABASE rock_fitness_test;"
```

- This folder is also an Obsidian vault. In Obsidian: Settings → Files and links → Excluded files, add `api`, `web`, `node_modules` so code folders do not clutter search.

## File structure

```
.gitignore
package.json                         workspaces + root scripts
api/
  package.json
  knexfile.js                        dev/test/prod DB config
  vitest.config.js
  .env.example
  scripts/seed-owner.js              create first owner login
  src/
    config.js                        env config
    app.js                           createApp(): middleware, routers, 404, error handler
    server.js                        listen
    shared/errors.js                 AppError, asyncHandler, errorHandler
    db/connection.js                 knex instance
    db/migrations/
      20261119000001_create_users.js
      20261119000002_create_audit_log.js
    modules/audit/audit.service.js   recordAudit()
    modules/auth/
      auth.service.js                login, createUser, getUserById, publicUser
      auth.middleware.js             authenticate, requireRole
      auth.routes.js                 POST /login, GET /me
      users.routes.js                owner-only GET/POST /users
  tests/
    setup.js  helpers.js  migrations.test.js  app.test.js  auth.test.js  users.test.js
web/
  package.json  vite.config.js  index.html
  src/
    main.jsx  App.jsx  theme.css
    api/client.js
    auth/AuthContext.jsx  ProtectedRoute.jsx  ProtectedRoute.test.jsx
    components/Layout.jsx  StatCard.jsx
    pages/Login.jsx  Dashboard.jsx  ComingSoon.jsx
```

---

### Task 1: Repo init and root tooling

**Files:**
- Create: `.gitignore`
- Create: `package.json`

- [ ] **Step 1: Initialise git**

Run (in the project root `Gym Rock`):

```bash
git init
```

Expected: `Initialized empty Git repository`.

- [ ] **Step 2: Create `.gitignore`**

```gitignore
node_modules/
dist/
.env
*.log
.obsidian/workspace*.json
.obsidian/cache
```

- [ ] **Step 3: Create root `package.json`**

```json
{
  "name": "rock-fitness",
  "private": true,
  "workspaces": ["api", "web"],
  "scripts": {
    "dev:api": "npm -w api run dev",
    "dev:web": "npm -w web run dev",
    "test": "npm -w api test && npm -w web test"
  }
}
```

- [ ] **Step 4: Commit**

```bash
git add .gitignore package.json docs Home.md "00 Inbox" "01 Project" "02 Product" "03 Architecture" "04 Development" "05 Design" "06 Operations" "07 Meetings" "08 Resources" "09 Archive" Templates Attachments .obsidian/app.json .obsidian/templates.json .obsidian/daily-notes.json .obsidian/core-plugins.json
git commit -m "chore: init repo with workspaces, vault notes and design spec"
```

---

### Task 2: API scaffold and config

**Files:**
- Create: `api/package.json`, `api/knexfile.js`, `api/.env.example`, `api/vitest.config.js`
- Create: `api/src/config.js`, `api/src/db/connection.js`

- [ ] **Step 1: Create `api/package.json`**

```json
{
  "name": "api",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "cross-env NODE_ENV=development node --watch src/server.js",
    "start": "node src/server.js",
    "migrate": "knex migrate:latest --knexfile knexfile.js",
    "seed:owner": "node scripts/seed-owner.js",
    "test": "cross-env NODE_ENV=test vitest run"
  },
  "dependencies": {
    "bcryptjs": "^2.4.3",
    "cors": "^2.8.5",
    "dotenv": "^16.4.5",
    "express": "^4.19.2",
    "jsonwebtoken": "^9.0.2",
    "knex": "^3.1.0",
    "mysql2": "^3.11.0",
    "zod": "^3.23.8"
  },
  "devDependencies": {
    "cross-env": "^7.0.3",
    "supertest": "^7.0.0",
    "vitest": "^2.1.0"
  }
}
```

- [ ] **Step 2: Create `api/knexfile.js`**

```js
import 'dotenv/config';

const base = {
  client: 'mysql2',
  migrations: { directory: './src/db/migrations' },
};

const connection = (database) => ({
  host: process.env.DB_HOST || '127.0.0.1',
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  database,
});

export default {
  development: { ...base, connection: connection(process.env.DB_NAME || 'rock_fitness') },
  test: { ...base, connection: connection(process.env.DB_NAME_TEST || 'rock_fitness_test') },
  production: { ...base, connection: connection(process.env.DB_NAME) },
};
```

- [ ] **Step 3: Create `api/.env.example`**

```env
PORT=4000
DB_HOST=127.0.0.1
DB_PORT=3306
DB_USER=root
DB_PASSWORD=
DB_NAME=rock_fitness
DB_NAME_TEST=rock_fitness_test
JWT_SECRET=change-me-to-a-long-random-string
JWT_EXPIRES_IN=12h
```

Then copy it for local use:

```bash
cp api/.env.example api/.env
```

Edit `api/.env` and set `DB_PASSWORD` to your MySQL root password.

- [ ] **Step 4: Create `api/src/config.js`**

```js
import 'dotenv/config';

const env = process.env.NODE_ENV || 'development';
const DEV_ENVS = ['development', 'test'];

function jwtSecret() {
  const secret = process.env.JWT_SECRET;
  if (secret) {
    if (!DEV_ENVS.includes(process.env.NODE_ENV) && secret.length < 32) {
      throw new Error('JWT_SECRET must be at least 32 characters outside development/test');
    }
    return secret;
  }
  // Fail closed: the fallback is allowed only when NODE_ENV is explicitly development or test.
  if (!DEV_ENVS.includes(process.env.NODE_ENV)) {
    throw new Error('JWT_SECRET is required (set NODE_ENV=development for local use)');
  }
  return 'dev-secret-change-me';
}

export const config = {
  env,
  port: Number(process.env.PORT || 4000),
  jwtSecret: jwtSecret(),
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '12h',
};
```

- [ ] **Step 5: Create `api/src/db/connection.js`**

```js
import knex from 'knex';
import knexfile from '../../knexfile.js';
import { config } from '../config.js';

export const db = knex(knexfile[config.env]);
```

- [ ] **Step 6: Create `api/vitest.config.js`**

```js
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    setupFiles: ['./tests/setup.js'],
    fileParallelism: false,
  },
});
```

- [ ] **Step 7: Install dependencies**

Run (project root):

```bash
npm install
```

Expected: installs both workspaces without errors (web has no package.json yet, so only `api` installs; that is fine).

- [ ] **Step 8: Commit**

```bash
git add api package.json package-lock.json
git commit -m "chore(api): scaffold config, knex and vitest setup"
```

---

### Task 3: Migrations and test database setup

**Files:**
- Create: `api/tests/setup.js`, `api/tests/migrations.test.js`
- Create: `api/src/db/migrations/20261119000001_create_users.js`
- Create: `api/src/db/migrations/20261119000002_create_audit_log.js`

- [ ] **Step 1: Create the test setup `api/tests/setup.js`**

```js
import { beforeAll, afterAll } from 'vitest';
import { db } from '../src/db/connection.js';

beforeAll(async () => {
  await db.migrate.latest();
});

afterAll(async () => {
  await db.destroy();
});
```

- [ ] **Step 2: Write the failing test `api/tests/migrations.test.js`**

```js
import { describe, it, expect } from 'vitest';
import { db } from '../src/db/connection.js';

describe('migrations', () => {
  it('creates users table with expected columns', async () => {
    const cols = Object.keys(await db('users').columnInfo());
    expect(cols).toEqual(
      expect.arrayContaining([
        'id', 'username', 'display_name', 'password_hash', 'role', 'status', 'last_login_at',
      ]),
    );
  });

  it('creates audit_log table with expected columns', async () => {
    const cols = Object.keys(await db('audit_log').columnInfo());
    expect(cols).toEqual(
      expect.arrayContaining([
        'id', 'actor_id', 'entity', 'entity_id', 'action', 'before_json', 'after_json', 'created_at',
      ]),
    );
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run:

```bash
npm -w api test -- migrations
```

Expected: FAIL (the arrays are empty because the tables do not exist).

- [ ] **Step 4: Create `api/src/db/migrations/20261119000001_create_users.js`**

```js
export async function up(knex) {
  await knex.schema.createTable('users', (t) => {
    t.increments('id');
    t.string('username', 50).notNullable().unique();
    t.string('display_name', 100).notNullable();
    t.string('password_hash', 100).notNullable();
    t.enu('role', ['owner', 'staff']).notNullable().defaultTo('staff');
    t.enu('status', ['active', 'disabled']).notNullable().defaultTo('active');
    t.timestamp('last_login_at').nullable();
    t.timestamps(true, true);
  });
}

export async function down(knex) {
  await knex.schema.dropTableIfExists('users');
}
```

- [ ] **Step 5: Create `api/src/db/migrations/20261119000002_create_audit_log.js`**

```js
export async function up(knex) {
  await knex.schema.createTable('audit_log', (t) => {
    t.increments('id');
    t.integer('actor_id').unsigned().nullable();
    t.string('entity', 50).notNullable();
    t.string('entity_id', 50).notNullable();
    t.string('action', 50).notNullable();
    t.json('before_json').nullable();
    t.json('after_json').nullable();
    t.timestamp('created_at').notNullable().defaultTo(knex.fn.now());
    t.index(['entity', 'entity_id']);
  });
}

export async function down(knex) {
  await knex.schema.dropTableIfExists('audit_log');
}
```

- [ ] **Step 6: Run test to verify it passes**

Run:

```bash
npm -w api test -- migrations
```

Expected: PASS (2 tests). If it fails with a connection error, check `api/.env` credentials and that both databases exist.

- [ ] **Step 7: Migrate the dev database too**

```bash
npm -w api run migrate
```

Expected: `Batch 1 run: 2 migrations`.

- [ ] **Step 8: Commit**

```bash
git add api
git commit -m "feat(api): add users and audit_log migrations"
```

---

### Task 4: App skeleton with consistent error shape

**Files:**
- Create: `api/src/shared/errors.js`, `api/src/app.js`, `api/src/server.js`
- Test: `api/tests/app.test.js`

- [ ] **Step 1: Write the failing test `api/tests/app.test.js`**

```js
import request from 'supertest';
import { describe, it, expect } from 'vitest';
import { createApp } from '../src/app.js';

const app = createApp();

describe('app', () => {
  it('GET /api/health returns ok', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });
  });

  it('unknown route returns the consistent 404 error shape', async () => {
    const res = await request(app).get('/api/nope');
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: { code: 'NOT_FOUND', message: 'Route not found' } });
  });

  it('malformed JSON returns 400 BAD_JSON', async () => {
    const res = await request(app)
      .post('/api/health')
      .set('Content-Type', 'application/json')
      .send('{bad json');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('BAD_JSON');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
npm -w api test -- app
```

Expected: FAIL (cannot resolve `../src/app.js`).

- [ ] **Step 3: Create `api/src/shared/errors.js`**

```js
import { ZodError } from 'zod';

export class AppError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const asyncHandler = (fn) => (req, res, next) =>
  Promise.resolve(fn(req, res, next)).catch(next);

// eslint-disable-next-line no-unused-vars
export function errorHandler(err, req, res, next) {
  if (err instanceof AppError) {
    return res
      .status(err.status)
      .json({ error: { code: err.code, message: err.message, details: err.details } });
  }
  if (err instanceof ZodError) {
    return res.status(400).json({
      error: { code: 'VALIDATION_ERROR', message: 'Invalid input', details: err.issues },
    });
  }
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: { code: 'BAD_JSON', message: 'Malformed JSON body' } });
  }
  console.error(err);
  return res.status(500).json({ error: { code: 'INTERNAL', message: 'Something went wrong' } });
}
```

- [ ] **Step 4: Create `api/src/app.js`**

```js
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
```

- [ ] **Step 5: Create `api/src/server.js`**

```js
import { createApp } from './app.js';
import { config } from './config.js';

createApp().listen(config.port, () => {
  console.log(`API listening on http://localhost:${config.port}`);
});
```

- [ ] **Step 6: Run test to verify it passes**

```bash
npm -w api test -- app
```

Expected: PASS (3 tests).

- [ ] **Step 7: Commit**

```bash
git add api
git commit -m "feat(api): app skeleton with consistent error responses"
```

---

### Task 5: Auth service and login endpoint

**Files:**
- Create: `api/src/modules/auth/auth.service.js`, `api/src/modules/auth/auth.routes.js`
- Create: `api/tests/helpers.js`
- Modify: `api/src/app.js`
- Test: `api/tests/auth.test.js`

- [ ] **Step 1: Create test helpers `api/tests/helpers.js`**

```js
import request from 'supertest';
import { db } from '../src/db/connection.js';
import { createUser } from '../src/modules/auth/auth.service.js';

export async function resetDb() {
  await db('audit_log').del();
  await db('users').del();
}

export async function makeUser(overrides = {}) {
  const user = {
    username: 'owner',
    displayName: 'Owner',
    password: 'pass1234',
    role: 'owner',
    ...overrides,
  };
  const id = await createUser(user);
  return { id, ...user };
}

export async function loginToken(app, { username, password }) {
  const res = await request(app).post('/api/auth/login').send({ username, password });
  return res.body.token;
}
```

- [ ] **Step 2: Write the failing test `api/tests/auth.test.js`**

```js
import request from 'supertest';
import { describe, it, expect, beforeEach } from 'vitest';
import { createApp } from '../src/app.js';
import { db } from '../src/db/connection.js';
import { resetDb, makeUser } from './helpers.js';

const app = createApp();
beforeEach(resetDb);

describe('POST /api/auth/login', () => {
  it('returns a token and the public user on valid credentials', async () => {
    await makeUser();
    const res = await request(app)
      .post('/api/auth/login')
      .send({ username: 'owner', password: 'pass1234' });
    expect(res.status).toBe(200);
    expect(typeof res.body.token).toBe('string');
    expect(res.body.user).toEqual({
      id: expect.any(Number),
      username: 'owner',
      displayName: 'Owner',
      role: 'owner',
    });
    expect(JSON.stringify(res.body)).not.toContain('password');
  });

  it('rejects a wrong password with INVALID_CREDENTIALS', async () => {
    await makeUser();
    const res = await request(app)
      .post('/api/auth/login')
      .send({ username: 'owner', password: 'wrong-pass' });
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_CREDENTIALS');
  });

  it('rejects an unknown user with the same error', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({ username: 'ghost', password: 'pass1234' });
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_CREDENTIALS');
  });

  it('rejects a disabled user', async () => {
    await makeUser({ username: 'gone' });
    await db('users').where({ username: 'gone' }).update({ status: 'disabled' });
    const res = await request(app)
      .post('/api/auth/login')
      .send({ username: 'gone', password: 'pass1234' });
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_CREDENTIALS');
  });

  it('returns 400 VALIDATION_ERROR when fields are missing', async () => {
    const res = await request(app).post('/api/auth/login').send({ username: 'owner' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('records last_login_at', async () => {
    await makeUser();
    await request(app).post('/api/auth/login').send({ username: 'owner', password: 'pass1234' });
    const row = await db('users').where({ username: 'owner' }).first();
    expect(row.last_login_at).not.toBeNull();
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

```bash
npm -w api test -- auth
```

Expected: FAIL (cannot resolve `auth.service.js`).

- [ ] **Step 4: Create `api/src/modules/auth/auth.service.js`**

```js
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { db } from '../../db/connection.js';
import { config } from '../../config.js';
import { AppError } from '../../shared/errors.js';

export function publicUser(row) {
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    role: row.role,
  };
}

export async function getUserById(id) {
  return db('users').where({ id }).first();
}

export async function createUser({ username, displayName, password, role = 'staff' }) {
  const passwordHash = await bcrypt.hash(password, 10);
  try {
    const [id] = await db('users').insert({
      username,
      display_name: displayName,
      password_hash: passwordHash,
      role,
    });
    return id;
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') {
      throw new AppError(409, 'USERNAME_TAKEN', 'That username is already in use');
    }
    throw err;
  }
}

export async function login(username, password) {
  const user = await db('users').where({ username }).first();
  const ok = user && user.status === 'active' && (await bcrypt.compare(password, user.password_hash));
  if (!ok) {
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid username or password');
  }
  await db('users').where({ id: user.id }).update({ last_login_at: db.fn.now() });
  const token = jwt.sign({ sub: user.id, role: user.role }, config.jwtSecret, {
    expiresIn: config.jwtExpiresIn,
  });
  return { token, user: publicUser(user) };
}
```

- [ ] **Step 5: Create `api/src/modules/auth/auth.routes.js`**

```js
import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../../shared/errors.js';
import { login } from './auth.service.js';

const loginSchema = z.object({
  username: z.string().trim().min(1),
  password: z.string().min(1),
});

const router = Router();

router.post(
  '/login',
  asyncHandler(async (req, res) => {
    const { username, password } = loginSchema.parse(req.body);
    res.json(await login(username, password));
  }),
);

export default router;
```

- [ ] **Step 6: Mount the router in `api/src/app.js`**

Replace:

```js
import { AppError, errorHandler } from './shared/errors.js';
```

with:

```js
import { AppError, errorHandler } from './shared/errors.js';
import authRoutes from './modules/auth/auth.routes.js';
```

and replace:

```js
  // module routers are mounted above this line
```

with:

```js
  app.use('/api/auth', authRoutes);
  // module routers are mounted above this line
```

- [ ] **Step 7: Run test to verify it passes**

```bash
npm -w api test -- auth
```

Expected: PASS (6 tests).

- [ ] **Step 8: Commit**

```bash
git add api
git commit -m "feat(api): login endpoint with JWT and bcrypt"
```

---

### Task 6: Auth middleware and `/me`

**Files:**
- Create: `api/src/modules/auth/auth.middleware.js`
- Modify: `api/src/modules/auth/auth.routes.js`
- Modify: `api/tests/auth.test.js` (append)

- [ ] **Step 1: Append the failing tests to `api/tests/auth.test.js`**

Add this import at the top of the file (extend the existing helpers import):

```js
import { resetDb, makeUser, loginToken } from './helpers.js';
```

(replace the existing `import { resetDb, makeUser } from './helpers.js';` line), then append at the end of the file:

```js
describe('GET /api/auth/me', () => {
  it('returns 401 UNAUTHENTICATED without a token', async () => {
    const res = await request(app).get('/api/auth/me');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('returns 401 for a garbage token', async () => {
    const res = await request(app).get('/api/auth/me').set('Authorization', 'Bearer nonsense');
    expect(res.status).toBe(401);
  });

  it('returns the current user with a valid token', async () => {
    await makeUser();
    const token = await loginToken(app, { username: 'owner', password: 'pass1234' });
    const res = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.user.username).toBe('owner');
    expect(res.body.user.role).toBe('owner');
  });

  it('rejects a token whose user was disabled afterwards', async () => {
    await makeUser();
    const token = await loginToken(app, { username: 'owner', password: 'pass1234' });
    await db('users').where({ username: 'owner' }).update({ status: 'disabled' });
    const res = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(401);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
npm -w api test -- auth
```

Expected: the new `/me` tests FAIL with 404.

- [ ] **Step 3: Create `api/src/modules/auth/auth.middleware.js`**

```js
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
    payload = jwt.verify(token, config.jwtSecret);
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
```

- [ ] **Step 4: Add `/me` to `api/src/modules/auth/auth.routes.js`**

Add the import below the existing imports:

```js
import { authenticate } from './auth.middleware.js';
```

and add this route before `export default router;`:

```js
router.get('/me', authenticate, (req, res) => {
  res.json({ user: req.user });
});
```

- [ ] **Step 5: Run test to verify it passes**

```bash
npm -w api test -- auth
```

Expected: PASS (10 tests).

- [ ] **Step 6: Commit**

```bash
git add api
git commit -m "feat(api): authenticate/requireRole middleware and /me"
```

---

### Task 7: Audit service and owner-only user management

**Files:**
- Create: `api/src/modules/audit/audit.service.js`, `api/src/modules/auth/users.routes.js`
- Modify: `api/src/app.js`
- Test: `api/tests/users.test.js`

- [ ] **Step 1: Write the failing test `api/tests/users.test.js`**

```js
import request from 'supertest';
import { describe, it, expect, beforeEach } from 'vitest';
import { createApp } from '../src/app.js';
import { db } from '../src/db/connection.js';
import { resetDb, makeUser, loginToken } from './helpers.js';

const app = createApp();
beforeEach(resetDb);

async function tokens() {
  await makeUser({ username: 'owner', role: 'owner' });
  await makeUser({ username: 'staffy', displayName: 'Staffy', role: 'staff' });
  return {
    owner: await loginToken(app, { username: 'owner', password: 'pass1234' }),
    staff: await loginToken(app, { username: 'staffy', password: 'pass1234' }),
  };
}

describe('/api/users (owner only)', () => {
  it('returns 401 without a token', async () => {
    const res = await request(app).get('/api/users');
    expect(res.status).toBe(401);
  });

  it('returns 403 FORBIDDEN for staff', async () => {
    const { staff } = await tokens();
    const res = await request(app).get('/api/users').set('Authorization', `Bearer ${staff}`);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  it('lets the owner list users without password data', async () => {
    const { owner } = await tokens();
    const res = await request(app).get('/api/users').set('Authorization', `Bearer ${owner}`);
    expect(res.status).toBe(200);
    expect(res.body.users).toHaveLength(2);
    expect(JSON.stringify(res.body)).not.toContain('password');
    expect(res.body.users[0]).toHaveProperty('status');
  });

  it('lets the owner create a staff user who can then log in', async () => {
    const { owner } = await tokens();
    const res = await request(app)
      .post('/api/users')
      .set('Authorization', `Bearer ${owner}`)
      .send({ username: 'newbie', displayName: 'New Bie', password: 'longenough1' });
    expect(res.status).toBe(201);
    expect(res.body.user).toMatchObject({ username: 'newbie', role: 'staff' });

    const loginRes = await request(app)
      .post('/api/auth/login')
      .send({ username: 'newbie', password: 'longenough1' });
    expect(loginRes.status).toBe(200);
  });

  it('rejects a duplicate username with 409', async () => {
    const { owner } = await tokens();
    const res = await request(app)
      .post('/api/users')
      .set('Authorization', `Bearer ${owner}`)
      .send({ username: 'staffy', displayName: 'Dup', password: 'longenough1' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('USERNAME_TAKEN');
  });

  it('rejects a short password with 400', async () => {
    const { owner } = await tokens();
    const res = await request(app)
      .post('/api/users')
      .set('Authorization', `Bearer ${owner}`)
      .send({ username: 'shorty', displayName: 'Shorty', password: 'abc' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('writes an audit_log row when a user is created', async () => {
    const { owner } = await tokens();
    await request(app)
      .post('/api/users')
      .set('Authorization', `Bearer ${owner}`)
      .send({ username: 'audited', displayName: 'Audited', password: 'longenough1' });
    const rows = await db('audit_log');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ entity: 'user', action: 'create' });
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
npm -w api test -- users
```

Expected: FAIL (routes return 404).

- [ ] **Step 3: Create `api/src/modules/audit/audit.service.js`**

```js
import { db } from '../../db/connection.js';

/**
 * Append one row to audit_log. Pass a knex transaction as `trx` to make the
 * audit row part of the same transaction as the change it describes.
 */
export async function recordAudit(
  { actorId = null, entity, entityId, action, before = null, after = null },
  trx = db,
) {
  await trx('audit_log').insert({
    actor_id: actorId,
    entity,
    entity_id: String(entityId),
    action,
    before_json: before ? JSON.stringify(before) : null,
    after_json: after ? JSON.stringify(after) : null,
  });
}
```

- [ ] **Step 4: Create `api/src/modules/auth/users.routes.js`**

```js
import { Router } from 'express';
import { z } from 'zod';
import { db } from '../../db/connection.js';
import { asyncHandler } from '../../shared/errors.js';
import { authenticate, requireRole } from './auth.middleware.js';
import { createUser, getUserById, publicUser } from './auth.service.js';
import { recordAudit } from '../audit/audit.service.js';

const createSchema = z.object({
  username: z.string().trim().min(3).max(50),
  displayName: z.string().trim().min(1).max(100),
  password: z.string().min(8).max(100),
  role: z.enum(['owner', 'staff']).default('staff'),
});

const router = Router();
router.use(authenticate, requireRole('owner'));

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const rows = await db('users').orderBy('id');
    res.json({
      users: rows.map((r) => ({
        ...publicUser(r),
        status: r.status,
        lastLoginAt: r.last_login_at,
      })),
    });
  }),
);

router.post(
  '/',
  asyncHandler(async (req, res) => {
    const input = createSchema.parse(req.body);
    const id = await createUser(input);
    const created = publicUser(await getUserById(id));
    await recordAudit({
      actorId: req.user.id,
      entity: 'user',
      entityId: id,
      action: 'create',
      after: created,
    });
    res.status(201).json({ user: created });
  }),
);

export default router;
```

- [ ] **Step 5: Mount in `api/src/app.js`**

Add below the `authRoutes` import:

```js
import usersRoutes from './modules/auth/users.routes.js';
```

and below `app.use('/api/auth', authRoutes);` add:

```js
  app.use('/api/users', usersRoutes);
```

- [ ] **Step 6: Run the full API suite**

```bash
npm -w api test
```

Expected: PASS (all files: migrations 2, app 3, auth 10, users 7).

- [ ] **Step 7: Commit**

```bash
git add api
git commit -m "feat(api): audit service and owner-only user management"
```

---

### Task 8: Seed the first owner

**Files:**
- Create: `api/scripts/seed-owner.js`

- [ ] **Step 1: Create `api/scripts/seed-owner.js`**

```js
import { db } from '../src/db/connection.js';
import { createUser } from '../src/modules/auth/auth.service.js';

const username = process.env.OWNER_USERNAME;
const password = process.env.OWNER_PASSWORD;

if (!username || !password) {
  console.error('Set OWNER_USERNAME and OWNER_PASSWORD (password at least 8 chars).');
  process.exit(1);
}

try {
  const existing = await db('users').where({ username }).first();
  if (existing) {
    console.log(`User "${username}" already exists, nothing to do.`);
  } else {
    await createUser({ username, displayName: 'Owner', password, role: 'owner' });
    console.log(`Owner "${username}" created.`);
  }
} finally {
  await db.destroy();
}
```

- [ ] **Step 2: Run it against the dev database**

Choose your own password (do not reuse one from anywhere else):

```powershell
$env:OWNER_USERNAME = "owner"; $env:OWNER_PASSWORD = "<choose-a-password>"; npm -w api run seed:owner
```

Expected: `Owner "owner" created.`

- [ ] **Step 3: Start the API and check health**

```bash
npm run dev:api
```

In another terminal:

```bash
curl http://localhost:4000/api/health
```

Expected: `{"ok":true}`. Stop the server afterwards (Ctrl+C).

- [ ] **Step 4: Commit**

```bash
git add api/scripts
git commit -m "feat(api): seed script for first owner account"
```

---

### Task 9: Web scaffold and Rock Fitness theme

**Files:**
- Create: `web/package.json`, `web/vite.config.js`, `web/index.html`
- Create: `web/src/main.jsx`, `web/src/theme.css`

- [ ] **Step 1: Create `web/package.json`**

```json
{
  "name": "web",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "vite",
    "build": "vite build",
    "test": "vitest run"
  },
  "dependencies": {
    "react": "^18.3.1",
    "react-dom": "^18.3.1",
    "react-router-dom": "^6.26.2"
  },
  "devDependencies": {
    "@testing-library/dom": "^10.4.0",
    "@testing-library/react": "^16.0.1",
    "@vitejs/plugin-react": "^4.3.2",
    "jsdom": "^25.0.1",
    "vite": "^5.4.8",
    "vitest": "^2.1.0"
  }
}
```

- [ ] **Step 2: Create `web/vite.config.js`**

```js
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: { '/api': 'http://localhost:4000' },
  },
  test: {
    environment: 'jsdom',
    globals: true,
  },
});
```

- [ ] **Step 3: Create `web/index.html`**

```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Rock Fitness</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.jsx"></script>
  </body>
</html>
```

- [ ] **Step 4: Create `web/src/theme.css`**

```css
:root {
  --bg: #0b0b0b;
  --surface: #161616;
  --surface-2: #1f1f1f;
  --border: #2c2c2c;
  --text: #f5f5f5;
  --muted: #a0a0a0;
  --accent: #facc15;
  --accent-ink: #111111;
  --danger: #ef4444;
  --ok: #22c55e;
  --grace: #facc15;
  --expired: #ef4444;
  --inactive: #6b7280;
  --frozen: #3b82f6;
}

* { box-sizing: border-box; }
html, body, #root { height: 100%; }
body {
  margin: 0;
  background: var(--bg);
  color: var(--text);
  font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
}
a { color: var(--accent); }

.btn {
  background: var(--accent);
  color: var(--accent-ink);
  border: 0;
  border-radius: 6px;
  padding: 0.55rem 1rem;
  font-weight: 700;
  cursor: pointer;
}
.btn:disabled { opacity: 0.6; cursor: default; }
.btn-ghost { background: transparent; color: var(--text); border: 1px solid var(--border); }

.input {
  width: 100%;
  background: var(--surface-2);
  color: var(--text);
  border: 1px solid var(--border);
  border-radius: 6px;
  padding: 0.6rem 0.75rem;
}
.input:focus { outline: 2px solid var(--accent); }
.field { display: block; margin-bottom: 1rem; }
.field span { display: block; margin-bottom: 0.3rem; color: var(--muted); font-size: 0.85rem; }
.error { color: var(--danger); margin: 0 0 1rem; }

.card { background: var(--surface); border: 1px solid var(--border); border-radius: 10px; padding: 1.25rem; }
.stat-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 1rem; margin-bottom: 1.5rem; }
.stat-label { color: var(--muted); font-size: 0.85rem; }
.stat-value { color: var(--accent); font-size: 1.9rem; font-weight: 800; margin-top: 0.25rem; }

.badge { display: inline-block; padding: 0.15rem 0.6rem; border-radius: 999px; font-size: 0.75rem; font-weight: 700; color: #111; }
.badge-active { background: var(--ok); }
.badge-grace { background: var(--grace); }
.badge-expired { background: var(--expired); color: #fff; }
.badge-inactive { background: var(--inactive); color: #fff; }
.badge-frozen { background: var(--frozen); color: #fff; }

.shell { display: flex; min-height: 100%; }
.sidebar { width: 220px; background: var(--surface); border-right: 1px solid var(--border); padding: 1.25rem 0.75rem; flex-shrink: 0; }
.brand { font-weight: 900; letter-spacing: 0.08em; font-size: 1.15rem; padding: 0 0.75rem 1.25rem; }
.brand span { color: var(--accent); margin-left: 0.35rem; }
.nav-link { display: block; padding: 0.6rem 0.75rem; border-radius: 6px; color: var(--text); text-decoration: none; margin-bottom: 0.15rem; }
.nav-link:hover { background: var(--surface-2); }
.nav-link.active { background: var(--accent); color: var(--accent-ink); font-weight: 700; }
.main { flex: 1; display: flex; flex-direction: column; min-width: 0; }
.topbar { display: flex; justify-content: flex-end; align-items: center; gap: 1rem; padding: 0.75rem 1.5rem; border-bottom: 1px solid var(--border); color: var(--muted); }
.content { padding: 1.5rem; }
.page-title { margin: 0 0 1.25rem; }

.login-wrap { min-height: 100%; display: grid; place-items: center; padding: 1rem; }
.login-card { width: 100%; max-width: 380px; }
.login-card h1 { margin-top: 0; }
.login-card h1 span { color: var(--accent); }

@media (max-width: 720px) {
  .shell { flex-direction: column; }
  .sidebar { width: 100%; display: flex; flex-wrap: wrap; align-items: center; gap: 0.25rem; padding: 0.5rem; }
  .brand { padding: 0.25rem 0.5rem; }
}
```

- [ ] **Step 5: Create a temporary `web/src/main.jsx` to confirm the scaffold builds**

```jsx
import React from 'react';
import { createRoot } from 'react-dom/client';
import './theme.css';

createRoot(document.getElementById('root')).render(<p className="content">Rock Fitness</p>);
```

- [ ] **Step 6: Install and build**

```bash
npm install
npm -w web run build
```

Expected: build succeeds (`✓ built in ...`).

- [ ] **Step 7: Commit**

```bash
git add web package-lock.json
git commit -m "feat(web): vite scaffold and Rock Fitness yellow/black theme"
```

---

### Task 10: Web auth (API client, context, protected route, login)

**Files:**
- Create: `web/src/api/client.js`, `web/src/auth/AuthContext.jsx`, `web/src/auth/ProtectedRoute.jsx`, `web/src/pages/Login.jsx`
- Test: `web/src/auth/ProtectedRoute.test.jsx`

- [ ] **Step 1: Write the failing test `web/src/auth/ProtectedRoute.test.jsx`**

```jsx
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import ProtectedRoute from './ProtectedRoute.jsx';

const state = vi.hoisted(() => ({ auth: { user: null, loading: false } }));
vi.mock('./AuthContext.jsx', () => ({ useAuth: () => state.auth }));

function setup(roles) {
  return render(
    <MemoryRouter initialEntries={['/secret']}>
      <Routes>
        <Route path="/login" element={<p>login page</p>} />
        <Route path="/" element={<p>home page</p>} />
        <Route
          path="/secret"
          element={
            <ProtectedRoute roles={roles}>
              <p>secret content</p>
            </ProtectedRoute>
          }
        />
      </Routes>
    </MemoryRouter>,
  );
}

describe('ProtectedRoute', () => {
  it('redirects to /login when there is no user', () => {
    state.auth = { user: null, loading: false };
    setup();
    expect(screen.getByText('login page')).toBeTruthy();
  });

  it('shows a loading state while the session is being restored', () => {
    state.auth = { user: null, loading: true };
    setup();
    expect(screen.getByText('Loading…')).toBeTruthy();
  });

  it('renders children for a logged-in user', () => {
    state.auth = { user: { role: 'staff' }, loading: false };
    setup();
    expect(screen.getByText('secret content')).toBeTruthy();
  });

  it('redirects home when the role is not allowed', () => {
    state.auth = { user: { role: 'staff' }, loading: false };
    setup(['owner']);
    expect(screen.getByText('home page')).toBeTruthy();
  });

  it('allows the owner on an owner-only route', () => {
    state.auth = { user: { role: 'owner' }, loading: false };
    setup(['owner']);
    expect(screen.getByText('secret content')).toBeTruthy();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
npm -w web test
```

Expected: FAIL (cannot resolve `ProtectedRoute.jsx`).

- [ ] **Step 3: Create `web/src/api/client.js`**

```js
const TOKEN_KEY = 'rf_token';

export const tokenStore = {
  get() {
    try { return localStorage.getItem(TOKEN_KEY); } catch { return null; }
  },
  set(token) {
    try { localStorage.setItem(TOKEN_KEY, token); } catch { /* storage unavailable */ }
  },
  clear() {
    try { localStorage.removeItem(TOKEN_KEY); } catch { /* storage unavailable */ }
  },
};

export async function api(path, { method = 'GET', body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  const token = tokenStore.get();
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(`/api${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => null);

  if (!res.ok) {
    const err = new Error(data?.error?.message || 'Request failed');
    err.code = data?.error?.code;
    err.status = res.status;
    throw err;
  }
  return data;
}
```

- [ ] **Step 4: Create `web/src/auth/AuthContext.jsx`**

```jsx
import { createContext, useContext, useEffect, useState, useCallback } from 'react';
import { api, tokenStore } from '../api/client.js';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(Boolean(tokenStore.get()));

  useEffect(() => {
    if (!tokenStore.get()) return;
    api('/auth/me')
      .then((data) => setUser(data.user))
      .catch(() => tokenStore.clear())
      .finally(() => setLoading(false));
  }, []);

  const login = useCallback(async (username, password) => {
    const data = await api('/auth/login', { method: 'POST', body: { username, password } });
    tokenStore.set(data.token);
    setUser(data.user);
  }, []);

  const logout = useCallback(() => {
    tokenStore.clear();
    setUser(null);
  }, []);

  return (
    <AuthContext.Provider value={{ user, loading, login, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
```

- [ ] **Step 5: Create `web/src/auth/ProtectedRoute.jsx`**

```jsx
import { Navigate } from 'react-router-dom';
import { useAuth } from './AuthContext.jsx';

export default function ProtectedRoute({ roles, children }) {
  const { user, loading } = useAuth();
  if (loading) return <p className="content">Loading…</p>;
  if (!user) return <Navigate to="/login" replace />;
  if (roles && !roles.includes(user.role)) return <Navigate to="/" replace />;
  return children;
}
```

- [ ] **Step 6: Create `web/src/pages/Login.jsx`**

```jsx
import { useState } from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext.jsx';

export default function Login() {
  const { user, login } = useAuth();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  if (user) return <Navigate to="/" replace />;

  async function onSubmit(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await login(username, password);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <div className="login-wrap">
      <form className="card login-card" onSubmit={onSubmit}>
        <h1>ROCK<span>FITNESS</span></h1>
        {error && <p className="error">{error}</p>}
        <label className="field">
          <span>Username</span>
          <input className="input" value={username} onChange={(e) => setUsername(e.target.value)} autoFocus />
        </label>
        <label className="field">
          <span>Password</span>
          <input className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>
        <button className="btn" type="submit" disabled={busy}>
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
    </div>
  );
}
```

- [ ] **Step 7: Run test to verify it passes**

```bash
npm -w web test
```

Expected: PASS (5 tests).

- [ ] **Step 8: Commit**

```bash
git add web
git commit -m "feat(web): auth context, protected route and login page"
```

---

### Task 11: Layout shell, navigation and routes

**Files:**
- Create: `web/src/components/Layout.jsx`, `web/src/components/StatCard.jsx`
- Create: `web/src/pages/Dashboard.jsx`, `web/src/pages/ComingSoon.jsx`
- Create: `web/src/App.jsx`
- Modify: `web/src/main.jsx` (replace the temporary version)

- [ ] **Step 1: Create `web/src/components/StatCard.jsx`**

```jsx
export default function StatCard({ label, value }) {
  return (
    <div className="card">
      <div className="stat-label">{label}</div>
      <div className="stat-value">{value}</div>
    </div>
  );
}
```

- [ ] **Step 2: Create `web/src/components/Layout.jsx`**

```jsx
import { NavLink, Outlet } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext.jsx';

const NAV = [
  { to: '/', label: 'Dashboard', end: true },
  { to: '/members', label: 'Members' },
  { to: '/packages', label: 'Packages' },
  { to: '/trainers', label: 'Trainers' },
  { to: '/fees', label: 'Fees' },
  { to: '/accounts', label: 'Accounts' },
  { to: '/expenses', label: 'Expenses' },
  { to: '/reports', label: 'Reports' },
  { to: '/settings', label: 'Settings', ownerOnly: true },
];

export default function Layout() {
  const { user, logout } = useAuth();
  const items = NAV.filter((i) => !i.ownerOnly || user.role === 'owner');

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">ROCK<span>FITNESS</span></div>
        <nav>
          {items.map((i) => (
            <NavLink
              key={i.to}
              to={i.to}
              end={i.end}
              className={({ isActive }) => 'nav-link' + (isActive ? ' active' : '')}
            >
              {i.label}
            </NavLink>
          ))}
        </nav>
      </aside>
      <div className="main">
        <header className="topbar">
          <span>{user.displayName} · {user.role}</span>
          <button className="btn btn-ghost" onClick={logout}>Log out</button>
        </header>
        <main className="content">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
```

- [ ] **Step 3: Create `web/src/pages/ComingSoon.jsx`**

```jsx
export default function ComingSoon({ title }) {
  return (
    <>
      <h1 className="page-title">{title}</h1>
      <div className="card">This section is built in a later plan.</div>
    </>
  );
}
```

- [ ] **Step 4: Create `web/src/pages/Dashboard.jsx`**

```jsx
import StatCard from '../components/StatCard.jsx';

export default function Dashboard() {
  return (
    <>
      <h1 className="page-title">Dashboard</h1>
      <div className="stat-grid">
        <StatCard label="Cash received today" value="—" />
        <StatCard label="Expenses today" value="—" />
        <StatCard label="Cash in hand" value="—" />
        <StatCard label="Members expiring soon" value="—" />
      </div>
      <div className="card">Live figures arrive with the fees and accounts plans.</div>
    </>
  );
}
```

- [ ] **Step 5: Create `web/src/App.jsx`**

```jsx
import { Routes, Route, Navigate } from 'react-router-dom';
import ProtectedRoute from './auth/ProtectedRoute.jsx';
import Layout from './components/Layout.jsx';
import Login from './pages/Login.jsx';
import Dashboard from './pages/Dashboard.jsx';
import ComingSoon from './pages/ComingSoon.jsx';

const SECTIONS = ['members', 'packages', 'trainers', 'fees', 'accounts', 'expenses', 'reports'];
const titleCase = (s) => s.charAt(0).toUpperCase() + s.slice(1);

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route
        element={
          <ProtectedRoute>
            <Layout />
          </ProtectedRoute>
        }
      >
        <Route index element={<Dashboard />} />
        {SECTIONS.map((s) => (
          <Route key={s} path={s} element={<ComingSoon title={titleCase(s)} />} />
        ))}
        <Route
          path="settings"
          element={
            <ProtectedRoute roles={['owner']}>
              <ComingSoon title="Settings" />
            </ProtectedRoute>
          }
        />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
```

- [ ] **Step 6: Replace `web/src/main.jsx`**

```jsx
import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { AuthProvider } from './auth/AuthContext.jsx';
import App from './App.jsx';
import './theme.css';

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <BrowserRouter>
      <AuthProvider>
        <App />
      </AuthProvider>
    </BrowserRouter>
  </React.StrictMode>,
);
```

- [ ] **Step 7: Build and run all tests**

```bash
npm -w web run build
npm test
```

Expected: build succeeds; API tests (22) and web tests (5) all PASS.

- [ ] **Step 8: Commit**

```bash
git add web
git commit -m "feat(web): layout shell, navigation and routes"
```

---

### Task 12: End-to-end manual verification

- [ ] **Step 1: Start both servers** (two terminals)

```bash
npm run dev:api
```

```bash
npm run dev:web
```

- [ ] **Step 2: Verify in the browser** at `http://localhost:5173`

Check each item:
1. Visiting `/` redirects to `/login` (black page, yellow ROCKFITNESS heading).
2. A wrong password shows "Invalid username or password" in red.
3. Logging in as the seeded owner lands on the Dashboard with four yellow stat numbers.
4. The sidebar shows all nine items including **Settings**; the active item is yellow.
5. Refreshing the page keeps you logged in.
6. **Log out** returns to `/login`.
7. Create a staff user and confirm Settings is hidden for them and `/settings` redirects home:

```powershell
$t = (Invoke-RestMethod -Method Post -Uri http://localhost:4000/api/auth/login -ContentType 'application/json' -Body (@{username='owner';password='<your-owner-password>'} | ConvertTo-Json)).token
Invoke-RestMethod -Method Post -Uri http://localhost:4000/api/users -Headers @{Authorization="Bearer $t"} -ContentType 'application/json' -Body (@{username='staff1';displayName='Staff One';password='<choose-a-password>'} | ConvertTo-Json)
```

Expected: the second call returns the new staff user with `role: staff`.

- [ ] **Step 3: Final commit if anything was adjusted**

```bash
git status
git add -A
git commit -m "chore: finish plan 1 verification fixes"
```

(Skip the commit if `git status` shows a clean tree.)

---

## Self-review against the spec

**Covered by this plan:** monorepo and modular-monolith structure (spec §3); `users` and `audit_log` tables (§4); owner/staff roles with owner-only user management (§6); consistent API error shape (§10); yellow/black theme and status colour tokens (§9); navigation shell for every page in §7 (placeholders); audit service reusable inside transactions for later money operations (§4 money flow, §10).

**Deferred to later plans (by design):**
- Plan 2: `members`, `packages`, `trainers`, `memberships`, `freezes`, `coupons`, lifecycle and nightly status job (§4, §5), member list and profile pages (§7).
- Plan 3: `accounts`, `ledger_entries`, `fee_payments`, `expenses`, quick fee tick (§7.1), Fees/Accounts/Expenses pages.
- Plan 4: dashboard figures, reports (§8), settings page including staff-user UI and lifecycle rules.

**Placeholder scan:** no TBD/TODO steps; every code step contains full code. The only angle-bracket values are credentials the user must choose.

**Consistency check:** `publicUser` returns `{ id, username, displayName, role }` and is used identically by `login`, `authenticate`, and `users.routes`; `AppError(status, code, message)` argument order is the same everywhere; `recordAudit` accepts an optional `trx` for Plan 3; `ProtectedRoute` `roles` prop matches its test and `App.jsx` usage.
