# Rock Fitness Gym Management Web App: Design Spec

Date: 2026-11-19
Status: Draft for review

## 1. Summary

A web-based gym management system for **Rock Fitness** (single gym), replacing a Windows desktop product (Axissoftweb Gym Management System). Cloud-hosted so the owner can check numbers from anywhere. Yellow and black theme.

A ZKTeco K50 biometric terminal exists at the gym. Its integration is **phase 2**; v1 only prepares the data model for it.

## 2. Scope

### In v1
- Members: registration, photo, profile, status lifecycle
- Packages
- Trainers (with commission)
- Fees and dues (collect, partial pay, waive, reverse, expiry and due reports)
- Accounts: cash book, bank accounts, ledger, expenses
- Dashboard and reports
- Membership lifecycle: trial, grace, freeze, renew, upgrade/downgrade, late fee, discounts and coupons
- Staff and owner logins with roles, audit trail

### Phase 2
- K50 attendance bridge (member and daily attendance, expiry check at entry)

### Later list (not v1)
- POS, products and stock, POS profit and loss
- WhatsApp/SMS reminders and announcements
- Extra payment modes (JazzCash, Easypaisa), installments, refunds beyond reversal
- Member profile extras: medical notes, body measurements, workout and diet plans, lockers
- Classes and scheduling, payroll, staff attendance
- Member self-service portal, multi-branch, Urdu UI

### Non-goals
- Multi-tenant SaaS. The design stays single-gym; nothing is built for tenant isolation.
- Microservices.

## 3. Architecture

**Approach: modular monolith in one monorepo.**

- `web/`: React app (Vite), one folder of pages per module.
- `api/`: Node/Express API with JWT auth.
- MySQL: single source of truth.
- `bridge/`: phase 2 only. A small separate Node program on a gym PC that pulls punches from the K50 (TCP, typically port 4370) and posts them to the API. Not built in v1.

```
gym-rock/
  web/
  api/src/modules/
    auth/ members/ packages/ trainers/ fees/ accounts/ reports/
  api/src/db/        migrations, connection
  bridge/            (phase 2)
  docs/
```

Each API module has `routes -> service -> queries`. Modules call each other only through services, never another module's tables. Reports are read-only and may join across tables.

## 4. Data model

- `users`: staff and owner logins, `role` (owner/staff), last login, status.
- `members`: member ID, name, relative's name, gender, contact, NIC, address, height, weight, photo, status, join date, `device_user_id` (nullable until phase 2).
- `packages`: name, gender, period (monthly/quarterly/half-yearly/yearly), price, active flag.
- `trainers`: name, contact, `is_personal_trainer`, `is_gym_trainer`, status.
- `memberships`: one row per member and package period: package, trainer, admission fee, monthly fee, trainer fee, trainer commission %, start date, `expiry_date`.
- `freezes`: membership, start date, days, reason, approved_by.
- `coupons`: code, type (percent/flat), value, expiry, usage limit, used count.
- `accounts`: cash book and each bank account, opening balance.
- `ledger_entries`: **append-only**. Account, date, debit, credit, description, source reference (fee payment, expense, reversal).
- `fee_payments`: member, date, amount due, discount (with coupon/approver), waived, late fee, paid, balance carried, account, received_by, stored trainer commission.
- `expense_heads`, `expenses`: head, date, description, amount.
- `audit_log`: actor, entity, action, before/after, timestamp.
- `notes`: member, author, text, date.
- `settings`: grace days, late fee rule, freeze limits, renew-from rule, receipt format, gym details.

### Money flow
1. Collecting a fee writes `fee_payments` and its `ledger_entries` row in **one database transaction**.
2. Expenses write a ledger debit the same way.
3. A member's due balance = amount due minus amount paid, carried forward. The new expiry is set when the fee is saved.
4. Ledger rows are never edited or deleted. Mistakes are fixed with reversing entries.
5. Trainer commission is computed at payment time and stored on the payment row, so later rate changes do not alter history.
6. Cash in hand, bank balances, daily totals and the dashboard are **derived** from the ledger and payments, never stored.

Assumptions: monthly fee is charged per member on their own expiry date (not a gym-wide billing day); trainer commission is a percentage of the fee paid out of gym takings.

## 5. Membership lifecycle

```
Trial -(pays admission)-> Active -(expiry passes)-> Grace -(grace ends)-> Expired
Active -(freeze)-> Frozen -(unfreeze or freeze ends)-> Active
Any -> Inactive (left) -(reactivate)-> Active or Expired
Any -> Blocked (owner only to set and clear)
```

- A nightly job updates statuses. Staff cannot set a status directly, except Inactive; only the owner can set or clear Blocked.
- **Trial:** free or discounted visit period (default 1 to 3 days), converts to Active on admission fee.
- **Grace:** default 3 days after expiry, still counts as active, shown yellow.
- **Expired vs Inactive:** Expired members renew in one click. Inactive means they left; reactivation starts a fresh membership.
- **Renew:** new expiry = old expiry + package period if Active or Grace; if Expired, today + period (setting selects the rule).
- **Upgrade/downgrade:** mid-period package change, price difference charged or credited, optional pro-rata.
- **Freeze:** start date plus days and reason; expiry extends by frozen days. Default 30 days per year before owner approval; max freeze per year configurable.
- **Late fee:** optional flat or per-day amount after grace; its own receipt line so it can be waived.
- **Discounts and coupons:** percent or flat on admission or monthly fee; named coupons with optional expiry and usage limit. Each discount records who gave it; staff discounts above a limit need owner approval.
- Every status change, freeze, renewal and discount writes to the audit log.

## 6. Roles and permissions

- **Staff:** add and edit members, collect fees, renew and freeze within configured limits, record expenses, view member and fee pages.
- **Owner:** everything staff can, plus reverse payments, waive fees, approve discounts and freezes beyond limits, delete or archive records, block members, view the full dashboard and financial reports, manage users and settings.

## 7. Pages and navigation

Every page follows: **stats strip, then searchable list, then click a row for a detail page.** Tables have Export to Excel and Print.

| Page | Stats | List | Detail |
|---|---|---|---|
| Dashboard `/` | Today's cash received, expenses, cash in hand, new members, expiring, dues | Quick links | n/a |
| Members `/members` | Total, active, expired, frozen, new this month, with dues | All members; filters by status, gender, package, trainer, join month, has dues; search by ID, name, phone | `/members/:id`: header card (photo, status, expiry countdown, quick actions) and tabs: Overview, Fees and ledger, Package history, Attendance (placeholder; manual check-in in v1, K50 in phase 2), Notes, audit trail |
| Packages `/packages` | Active packages, members per package, most popular | All packages | `/packages/:id`: details, price history, members on it; add, edit, delete here |
| Trainers `/trainers` | Total, members per trainer, commission this month | All trainers | `/trainers/:id`: assigned members, commission history |
| Fees `/fees` | Collected today and month, total due, expiring soon | Tabs: Due members, Expiring soon, Payments | `/fees/:memberId`: fee ledger, collect, receipt |
| Accounts `/accounts` | Cash in hand, bank balances | Accounts | `/accounts/:id`: ledger by date range |
| Expenses `/expenses` | Today, this month, top head | Expenses, filter by head and date | `/expenses/:id` |
| Reports `/reports` | n/a | Report list | Each report with date filters, Print, Export |
| Settings `/settings` | n/a | Users, gym details and logo, lifecycle rules, receipt format | n/a |

- **Delete rules:** records with no history can be deleted (owner only); records with money or history are archived or deactivated, and the UI says so.
- Add and edit open in a slide-over panel or full page so the list stays in context.
- Staff accounts (Settings, Users) is owner-only: add, reset password, disable, change role.

### 7.1 Quick fee tick (Fees page)

On the Fees page lists (Due members, Expiring soon), each row has a checkbox. Ticking a member (or several members, then **Collect selected**) records the fee in one step and it appears in the finances automatically.

- Defaults per row: amount = full amount due, account = cash book, date = today. A small confirm popover lets staff change the amount (partial pay), account, or apply a coupon before saving.
- Saving creates the `fee_payments` row and its `ledger_entries` credit in **one transaction**, extends the expiry, updates the member status, and writes the audit log.
- The dashboard, cash/bank balances and daily sales report read from the ledger, so they update immediately with no separate entry.
- Ticked rows then show as paid (with an undo for a short window; after that only the owner can reverse the payment).
- Bulk tick is limited to members whose due amount is already known; each member still gets its own payment and receipt.

## 8. Reports (v1)
Daily sales, dues, expiring fees, trainer commission, member list, cash/bank ledger, expense summary. All exportable to Excel and printable.

## 9. Theme
Black background and surfaces, yellow accent (buttons, active nav, badges, stat numbers), white text. Status colours separate: green Active, yellow Grace, red Expired, grey Inactive, blue Frozen. Rock Fitness logo in the header.

## 10. Error handling
- Inline form validation.
- Money operations in database transactions, so a failed save leaves no half-written ledger.
- API returns one consistent error shape; the UI shows it as a toast.

## 11. Testing
- Unit tests: fee, expiry, freeze, status, discount and commission logic.
- API tests per module against a test MySQL database.
- End-to-end flows: add member, collect fee, renew, freeze, daily dashboard totals.

## 12. Phase 2 readiness (K50)
- `members.device_user_id` exists from day one.
- A future `attendance` module will accept punches from the bridge, match them to members, and flag expired or frozen members.
- Before building, confirm the K50's connection method (expected: pull over LAN, no cloud push) with the actual device.

## 13. Open items
- Confirm default values for grace days, freeze limit, late fee and renew-from rule in Settings once the gym owner reviews them.
- Receipt layout and gym logo to be supplied by Rock Fitness.
