# Public Self-Registration — Design

## Context

Today every member is created by staff through the authenticated `members`
module (`POST /api/members`), and every `accounts`/`packages` endpoint sits
behind `authenticate`. There is no public-facing route anywhere in the API,
and no file-upload handling anywhere in the codebase.

This feature adds a public, unauthenticated page where a prospective member
can register themselves: enter their profile, pick a package, pick which gym
account to pay into, see the fixed amount due, upload a screenshot of their
bank/wallet transfer as proof, and submit. Staff then review each submission
and approve (creating the real member + recording the payment) or reject it.
Nothing the visitor submits touches the `members` table until staff approve
it — unverified or spam submissions never pollute real member data or stats.

Reachable from the public internet, not just the gym's local network. No
CAPTCHA for v1 — rate limiting and file validation are enough. No
status-check page for visitors (staff calls them); no trainer picker (staff
assigns a trainer later via the existing Members/Edit flow).

## Data model

New table `registration_requests`:

| column | type | notes |
|---|---|---|
| `id` | increments | |
| `name` | string(100) | required |
| `relative_name` | string(100) | nullable |
| `gender` | enum(male, female) | required |
| `phone` | string(30) | required |
| `nic` | string(20) | nullable |
| `address` | string(255) | nullable |
| `height_cm` | float | nullable |
| `weight_kg` | float | nullable |
| `package_id` | FK -> packages.id | required |
| `account_id` | FK -> accounts.id | required, the account the visitor paid into |
| `amount_due` | decimal | snapshotted at submission time from the package's price, so a later price change never retroactively changes what the visitor was shown/charged |
| `proof_image_path` | string | relative path under `api/uploads/registration-proofs/` |
| `status` | enum(pending, approved, rejected) | default `pending` |
| `rejection_reason` | string(255) | nullable, set on reject |
| `member_id` | FK -> members.id, nullable | set on approve |
| `reviewed_by` | FK -> users.id, nullable | |
| `reviewed_at` | datetime, nullable | |
| `created_at` | datetime | default now |

Same profile shape as `members`' existing `profile` zod schema, so approval
can pass it straight into `createMember` unchanged. No `trainer_id`,
`admission_fee`, or self-reported amount field — `amount_due` is always
computed server-side from the package price (admission fee is 0 for
self-registration; that matches `createMember`'s own default when
`admissionFee` is omitted).

## API

**New public router**, mounted without `authenticate`, e.g.
`api/src/modules/registration/registration.public.routes.js`:

- `GET /api/public/packages` — active packages only, same `{id, name, period,
  price}` shape staff see, just filtered to `active: true` and stripped of
  anything else.
- `GET /api/public/accounts` — active accounts only, reusing the exact
  non-owner projection that already exists in `accounts.routes.js`'s `GET /`
  (`{id, name, type, provider, accountNumber, active}` — balance was already
  excluded there, so it's safe to expose publicly as-is).
- `POST /api/public/registration-requests` — `multipart/form-data`: profile
  fields + `packageId` + `accountId` + `proofImage` file.
  - Rate limited per IP via `express-rate-limit` (5 requests/hour).
  - Rejects with 409 if a `pending` request already exists for that `phone`.
  - Validates `proofImage` via `multer`: mimetype whitelist
    (`image/jpeg`, `image/png`, `image/webp`), max size 5MB, stored at
    `api/uploads/registration-proofs/<uuid>.<ext>`.
  - Looks up the package server-side to compute `amountDue` (package price);
    the client-submitted amount, if any, is ignored.
  - Inserts the `registration_requests` row with `status: 'pending'`.
  - Responds `201` with just `{id}` — no status-check token, per the
    "staff calls them" decision.

**New staff-authenticated routes** (`authenticate` + existing role gating,
same module, different router):

- `GET /api/registration-requests?status=pending` — list for the review
  queue, joined with package/account names for display.
- `GET /api/registration-requests/:id/proof` — streams the proof image file.
  Never served from a static/public path — this is the only way to read it,
  and it requires `authenticate`.
- `POST /api/registration-requests/:id/approve` — in one transaction: calls
  the existing `createMember()` with the stored profile + `packageId`
  (`trainerId` omitted, staff assigns later), then calls the existing
  `collectFee()` fee-collection flow for that new member with
  `{accountId, paid: amountDue}` so the ledger entry, receipt, and first paid
  period are recorded exactly the way a staff-entered first payment is today.
  Sets `status: 'approved'`, `member_id`, `reviewed_by`, `reviewed_at`.
- `POST /api/registration-requests/:id/reject` — body `{reason}`. Sets
  `status: 'rejected'`, `rejection_reason`, `reviewed_by`, `reviewed_at`. No
  member is created.
- Both approve/reject 409 if the request isn't still `pending` (e.g. double
  click, or two staff reviewing at once).

## Frontend

- New public page `web/src/pages/Register.jsx`, route `/register`, outside
  the authenticated app shell (no sidebar/login). Single scrolling form (per
  the chosen layout): profile fields, then a package picker (cards showing
  name/period/price), then an account picker (shown only once a package is
  picked, since the amount due depends on it) displaying the fixed amount to
  transfer, then a file input for the proof screenshot, then submit. On
  success, replace the form with a plain "Thanks — we'll call you" message.
  Client-side validation mirrors the public endpoint's rules (required
  fields, image type/size) so obvious mistakes are caught before upload.
- New staff page `web/src/pages/RegistrationRequests.jsx`, added to the
  existing authenticated nav (owner + staff). Lists pending requests with
  the visitor's name/phone/package/amount and a thumbnail of the proof
  image (click to view full-size, loaded from the authenticated `:id/proof`
  route). Each row has **Approve** and **Reject** (reject prompts for a
  reason) actions, matching the existing action-button patterns elsewhere
  in the app (e.g. Members page row actions).

## Abuse protection

- Per-IP rate limit on the public submit endpoint (5/hour) via
  `express-rate-limit`.
- Duplicate-phone guard: a second submission while an earlier one from the
  same phone is still `pending` is rejected with a clear message ("You
  already have a pending request — we'll call you soon").
- `multer` enforces mimetype whitelist and 5MB size cap before the file ever
  touches disk.
- No CAPTCHA in v1 (explicitly deferred).

## Testing

New `api/tests/registration.test.js`:
- `GET /api/public/packages` — returns only active packages, no auth
  required, shape matches spec.
- `GET /api/public/accounts` — returns only active accounts, no balance
  field, no auth required.
- `POST /api/public/registration-requests` with valid data + image → 201,
  row created with `status: 'pending'` and server-computed `amountDue`.
- Same, with an unsupported mimetype or oversized file → 400, no row
  created, no file left on disk.
- Same, twice in a row with the same phone → second call 409.
- Same, 6 times from one IP within an hour → 6th call 429.
- `POST /:id/approve` as staff → 200; a real `members` row now exists with
  the submitted profile, a `fee_payments` row exists for `amountDue` against
  the chosen account, and the request's `status` is `approved`.
- `POST /:id/approve` twice → second call 409.
- `POST /:id/reject` with a reason as staff → 200, `status: 'rejected'`, no
  member created.
- `GET /:id/proof` without auth → 401.

## Out of scope

- CAPTCHA or any stronger bot defense (deferred to a later pass if abuse
  becomes a real problem).
- A visitor-facing status-check/lookup page (staff calls the visitor
  instead).
- Trainer assignment at registration time (done later via Members/Edit).
- Any payment-gateway integration or automatic verification of the
  uploaded screenshot (manual staff review only, same as the existing
  accounts feature's manual record-keeping).
- Configurable admission fee for self-registered members (always 0 for
  this flow; staff can still adjust it later through the normal member
  edit path if that's ever needed).
