# Plan 1 Progress Log

Plan: `docs/superpowers/plans/2026-11-19-plan-1-foundation-and-auth.md`
Method: subagent-driven, one implementer per batch of tasks, controller verifies tests and commits.

## Environment
- Node v24.14.1, npm 11.11.0
- MySQL 8 in Docker container `rock-mysql` (port 3306, root, empty password, dev only). Databases: `rock_fitness`, `rock_fitness_test`.
- Restart after reboot: start Docker Desktop, then `docker start rock-mysql`.

## Task status

| Tasks | What | Status | Commits |
|---|---|---|---|
| 1-4 | Repo init, API scaffold, migrations, app skeleton | Done, 5 API tests pass | a8c9711, 2b00afb, 60acec5, ab06227 |
| fix | Fail-closed JWT secret (security review finding) | Done | 78f7cc3 |
| 5-8 | Login, middleware, audit and users, owner seed | Done, 22 API tests pass (verified) | 205e2a7, 2906a3b, aaf6b7b, 23d6c66 |
| fix | Login timing and brute-force limits | Done, 25 API tests pass | ff3ee5c |
| fix | Limiter v2 (review round 2) | Done, 28 API tests pass | d25e18a |
| fix | Limiter v3 (review round 3) | Done, 29 API tests pass | see git log |
| 9-11 | Web scaffold, auth, layout shell | Done, 5 web tests pass, build ok (verified) | 2f3bb8d, 5f9f453, 402768a |
| 12 | End-to-end manual check | Done: all checks pass in browser | |
| final | Whole-implementation review | Pending (user decision on merge/next plan) | |

## Log
- 2026-11-19: Plan 1 written. MySQL not installed locally, so started it via Docker (user approved).
- 2026-11-19: Tasks 1-4 done by subagent, verified by controller (5 tests pass, tree clean).
- 2026-11-19: Security review flagged hardcoded JWT fallback; fixed so it fails closed outside dev/test and needs 32+ chars elsewhere. Plan file synced.
- 2026-11-19: Dispatched Tasks 5-8. Done and verified (22 tests). Dev owner seeded (username `owner`; password given to the user in chat only).
- 2026-11-19: Login hardening done: constant-time bcrypt compare (dummy hash), in-memory limiter (5 failures per username, 20 per IP, 15 min window, success clears), password max 128. 3 new tests, 25 total.

- 2026-11-19: Security review of the Task 5 commit flagged two medium issues (login timing reveals which usernames exist; no brute-force protection on login). Not touching those files while the Tasks 5-8 subagent is still editing them. Fix queued for right after it finishes: always run one bcrypt compare (dummy hash when user missing, status checked after), rate-limit `/api/auth/login` per IP and per username, cap password length at 128, with tests.

- 2026-11-19: Review round 2 on the limiter, all four findings fixed: attempts are now reserved before the password check (parallel bursts cannot bypass), the limiter keys on the account id (case variants share a bucket), lockout is per IP+account (5) with a higher account-wide cap (50) so one attacker cannot lock the owner out, username max 64, and the map is swept and hard-capped at 10000 entries. 3 new tests, 28 total.

- 2026-11-19: Tasks 9-11 done and verified (28 API + 5 web tests, build ok). Leftover API process from Task 8 killed (it held port 4000 with stale code).
- 2026-11-19: Review round 3: unknown usernames now get a per-name limiter bucket (no shared-bucket oracle); full table fails closed instead of evicting live counters; IPv6 grouped by /64, IPv4-mapped unwrapped. 1 new test, 29 total.

- 2026-11-19: Task 12 passed in browser: wrong password error, owner login, dashboard, 9 nav items, session survives reload, logout, staff sees 8 items and /settings redirects home. Dev staff user `staff1` created for testing.
- 2026-11-19: Review round 4: full limiter table now evicts oldest 10% instead of rejecting all logins (flood from many IPs could lock the owner out); IPv6 expanded before /64 grouping; unknown names fold accents like the DB collation. 29 tests pass. Commit 89598cb.
- 2026-11-19: Review round 5: eviction never removes real-account counters (user:id:*), so a flood cannot reset the per-account cap; the owner is still never locked out by a full table. Persistent lockout state and a /48 new-key limit left for production hardening.
- 2026-11-19: Design pass (frontend-design): login is a cropped yellow slab with giant Big Shoulders type beside a quiet form; sidebar uses a thin yellow active bar; dashboard leads with one yellow Cash in hand slab. Fonts: Big Shoulders Display + Hanken Grotesk (Google Fonts). Checked at 1280 and 375 wide, no overflow; 5 web tests, build ok.

## Plan 2 written (2026-11-20)
- `docs/superpowers/plans/2026-11-19-plan-2-members-and-lifecycle.md`, commit a91a97f. 16 tasks.
- Tasks 1-3: settings table, schema (packages, trainers, members, memberships, freezes, notes), pure lifecycle rules.
- Tasks 4-8: packages, trainers, members API, lifecycle actions (freeze, unfreeze, deactivate, reactivate, block), notes, hourly status refresh.
- Tasks 9-15: web shared UI, Packages, Trainers, Members list, member form, member profile, routes.
- Task 16: full verification and browser smoke test.
- Not started yet: execution. Plans 3 (fees, accounts, expenses) and 4 (dashboard, reports, settings UI) still to write.

## Plan 2 built (2026-11-20, branch plan-2-members)
- All 16 tasks done via subagents, each verified by re-running tests. 91 API tests and 30 web tests pass; web build ok.
- Browser/API smoke test: create package, trainer and members (RF-0001 starts as trial); freeze refused on trial; deactivate then reactivate gives expired; owner block/unblock works; staff get 403 on block and package create; notes and audit trail recorded.
- Fix: profile action buttons no longer stretch to header height.
- Not yet done: whole-branch review, merging plan-2-members into master. Next: Plan 3 (fees, accounts, expenses).

## Queued fixes
- [x] Constant-time login path (auth.service.js)
- [x] Rate limit and lockout on login, password max length (auth.routes.js)

## Open notes
- The seeded dev owner password is reported by the subagent only; it is not stored in any file.
- Two-stage per-task review was condensed: controller re-runs tests and checks commits instead.
- Limiter is in memory: resets on API restart. Behind a reverse proxy in production set `app.set('trust proxy', 1)` or every request looks like the proxy IP.
- A locked username blocks the real owner too for 15 minutes; accepted tradeoff for a single gym.

## 2026-11-20 — Plan 2 review fixes, design pass, merge
- Review fixes (4 commits): edit member with deactivated trainer, guarded refreshStatuses update, validated joinDate and list filters (400 instead of 500), stale-data guards on MemberDetail and Members search.
- Design pass: back links (member profile, add/edit form), yellow hatch profile slab, status-coloured stat tiles, row accent on hover, form section markers.
- Tests: 95 API, 35 web, build ok.
- Queued (deferred): server timezone in todayStr, auditing of auto status changes, staff fee-override limits, month-end renewal drift, gender change vs package check, freeze-in-grace behaviour, reactivate within trial window.

## 2026-11-20 — Design pass 2 (end of day)
- Packages and Trainers pages now use card grids: package price as the hero figure, trainer monograms, hover lift with yellow top edge, Edit/Delete revealed on hover or focus (always visible on touch).
- Members table redesigned: Member (avatar, name, code and phone), Package (with trainer), Expires (days left coloured amber/red), Status.
- Table headers coloured solid yellow with black text.
- Tests: 35 web passing, build ok. Checked visually at desktop width only; fuller grids and mobile for the new cards not yet viewed.
- Plan 2 is merged into master. Not pushed.

### Next
- Plan 3: accounts, ledger, fees and the quick tick, expenses.
- Plan 4: dashboard, reports, settings UI.
- Still open: final review of whole Plan 1 implementation, deployment plan, confirm K50 connection method before phase 2, deferred Plan 2 items listed above.

## 2026-11-20 — Plan 3 written
- Plan saved: `docs/superpowers/plans/2026-11-20-plan-3-fees-and-accounts.md` (10 tasks: 30-day cycle rule and settings, migrations, ledger and accounts, fee maths and coupons, fee service and quick tick, expenses with owner edit, fees/receipt/coupons pages, member Fees tab, accounts/ledger/expenses pages, live check).
- Rules decided: fee paid by ticking the member; expiry = previous expiry (or start date) + 30 days x package months, never counted from payment date; admission fee on first payment only; partial payments extend expiry and leave a balance; owner edits expenses via reversing entry plus new entry (ledger never edited); owner-only reversal, waivers, coupons, bank accounts.
- Not started. Execution approach (subagent-driven vs inline) to be chosen.

## 2026-11-20 — Plan 3 built (branch plan-3-fees)
- All 10 tasks done via subagents, each verified by re-running tests. 149 API tests and 46 web tests pass; web build ok.
- 30-day rule: expiry = previous expiry (or start date for the first payment) + 30 days x package months, never from the payment date. Admission fee on first payment only. Partial payments extend expiry and leave a balance, paid down later by a balance payment.
- New tables: accounts, ledger_entries (append-only), coupons, fee_payments, expense_heads, expenses.
- API: /api/accounts, /api/coupons, /api/fees (quote, collect, collect-balance, reverse, due, expiring, stats), /api/expenses. Owner-only: reversal, waivers, coupons, bank accounts, expense edits. Staff manual discount above the limit returns NEEDS_OWNER_APPROVAL.
- Web: Fees page with quick tick and collect dialog, coupons tab, receipt, member Fees tab, Accounts, account ledger, Expenses.
- Live check passed (dev DB): tick RF-0001 gives receipt and expiry start+30 days; half payment for RF-0002 shows Rs 1,500 owed, then balance payment clears it; owner reversal restores "not paid yet" and posts a debit; staff adds an expense, staff edit gets 403, owner edit posts reversal plus new entry; Fees page and dialog fit at 375px with no sideways scroll.
- Dev DB now holds test data: receipts R-00001 (reversed) to R-00003 and one expense.
- Not yet done: whole-branch review, merge into master. Not pushed.

### Next
- Plan 4: dashboard, reports, settings UI (late fee, staff discount limit, trainer commission totals).
- Still open: Plan 1 final review, deployment plan, K50 connection test before phase 2, deferred Plan 2 items (server timezone in todayStr, auditing auto status changes, gender change vs package, freeze in grace, reactivate within trial).

## 2026-11-20 — Plan 3 reviewed and merged
- Whole-branch review found 4 important issues, all fixed in b78522e: reversing a payment from an old membership (now 409 OLD_MEMBERSHIP), reversal now takes the member lock first, double-submit guard via expectedExpiry (409 STALE_QUOTE), and 100% discount/coupon payments with Rs 0 now allowed. Minor fixes: totalDue no longer counts not-yet-due cycles, real calendar-date validation, sub-cent amounts rejected.
- Stat boards on Fees, Expenses and Accounts redesigned (1812f88).
- 154 API and 46 web tests pass, build ok. plan-3-fees merged into master (869aaec). Not pushed.
- Decision (user): trainer commission accrues on balance payments too, on the amount received. Done, see the commission commit below.

## Plan 1 final review (2026-11-20)
No Critical or Important findings. Fixed the cheap Minors: JWT algorithm pinned to HS256 (sign and verify), `x-powered-by` disabled, CORS restricted via `CORS_ORIGIN` (unset = open, dev only), web client clears the token and logs out on any 401, `seed-owner.js` enforces the 8-100 character password rule.
- Deferred to the deployment plan: trust proxy hop count, helmet and production CORS, zod and react-router audit findings, graceful shutdown, refresh overlap guard, explicit `express.json` limit.
- Deferred to Plan 4: user management endpoints (reset password, disable, change role).
- Tests: 155 API, 46 web, build OK.

## Plan 4 planned (2026-11-20)
- Plan written: `docs/superpowers/plans/2026-11-20-plan-4-dashboard-reports-settings.md` (11 tasks).
- Scope: settings API and page (all spec settings, logo), user management, reports engine (7 reports, Excel and print), trainer commission, dashboard, receipt gym details.
- Deferred: lifecycle odds and ends, deployment hardening, K50 device.
- Status: not started, awaiting execution choice (subagent-driven preferred).

## Plan 4 built (2026-11-20)
- Branch `plan-4-dashboard-reports-settings`, 11 commits, done via subagents; I re-ran all suites myself: 220 API and 74 web tests pass, web build ok. Not pushed.
- Shipped: settings API and page (Gym / Rules / Users tabs, logo up to 100 KB), user management (edit role/status, reset password; guards against changing yourself and removing the last owner), reports engine with 7 reports (member list, dues, expiring for staff too; daily sales, trainer commission, expense summary, cash/bank ledger owner-only) with Excel export and print, live dashboard (owner also sees money figures), trainer detail page, gym details on receipts.
- New migration `20261122000001_fee_payments_trainer.js` adds `fee_payments.trainer_id`. Any other database needs `npm run migrate`.
- Decision: trainer commission is owner-only everywhere (list column, detail endpoint, report). Staff see trainers and their members, no earnings.
- Deferred: JWTs stay valid after a password reset until expiry (needs `password_changed_at` plus an `iat` check, a migration, in the deployment hardening plan); deployment hardening; lifecycle odds and ends; K50 connection test.
- Not checked in a browser: staff role, Excel download click, print preview, saving a setting and reloading, Users tab actions.
- Final review follow-up (258a1ad): staff lockdown. Found that older Plan 3 endpoints still showed staff cash/bank balances, ledgers, monthly totals and trainer commission. Now: account ledger and /fees/stats owner-only; staff account list has no balances; staff expense stats show today only; commission amounts and percentages stripped from staff responses and staff cannot set the percentage; Accounts hidden and route-guarded for staff. Also: member-list report rejects unknown status (400), settings amounts rounded to 2 decimals.
- Final counts: 228 API and 81 web tests pass, build ok. Staff dashboard still shows today's collected and total dues (kept, spec only makes the "full dashboard" owner-only).
- Plan 4 merged into master (460fe61). Not pushed.

## Plan 4 browser walkthrough (2026-11-21)
- Checked live as test users qa_owner / qa_staff (created in the dev DB, password in this note's author's head only; delete them when done). Staff: dashboard without money, no Accounts/Settings in menu, /settings and /accounts redirect to dashboard, ledger/fees stats/users/daily-sales/settings PATCH all 403, account list and trainers and payments carry no balances or commission. Owner: full dashboard money, Settings save persists across reload, Users tab lists users with self row protected, reset password (old password stops working), disable blocks login and re-enable restores it, self-demote 409, daily sales report renders, Excel export returns a valid xlsx.
- Not clicked: browser download of Excel and the print dialog (API output verified instead).
