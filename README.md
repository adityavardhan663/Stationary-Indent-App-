# Stationary-Indent-App-
System that replaces the paper register in a college stationery store. Faculty, staff and department heads request items on their phone, confirm with the phone's fingerprint sensor instead of a handwritten signature, and the store keeper issues the items from a web dashboard. Stocks are updated and reports are generated automatically.

---

## Architecture & Workflows

### 1. Counter Issue Queue (Phase 5A)
In `admin-web`, the Counter Issue Queue manages pending handover of approved stationery requisitions:
- **Urgency Levels**: `Urgent`, `Normal`, and `Not urgent` (defaults safely to `Normal` if missing or unrecognized).
- **Deterministic Sorting**:
  1. Priority order: `Urgent` (1), `Normal` (2), `Not urgent` (3).
  2. Earliest valid `neededBy` first; missing or invalid dates placed last.
  3. Equal priority and date tie-breaker: newest `createdAt` first (descending).
  4. Final tie-breaker: original input array order.
- **Date Normalization**: Target dates (`neededBy`) are parsed in UTC to prevent calendar day shifts across timezones. Supports ISO date-only (`YYYY-MM-DD`), ISO datetime, and human-readable dates (`DD MMM YYYY`). Impossible calendar dates (such as `2026-02-30`) are safely rejected and treated as missing.
- **Data Safety**: All queue sorting and normalization routines are purely non-mutating.

### 2. Development Demo Staff Account Seeding (Phase 5B)
A dedicated script creates a demo `staff` user for development testing:
- **Script**: `npm run seed:demo --prefix backend` (`node backend/src/scripts/seedDemoStaff.js`)
- **Required Guards** (ALL must hold, otherwise script refuses execution):
  - `NODE_ENV=development` (strictly refuses execution in `production` or other environments).
  - `ALLOW_DEMO_SEED=true` (explicit opt-in flag).
  - `DEMO_STAFF_PASSWORD=<password>` (password provided exclusively via environment variable; never hardcoded or logged).
  - `MONGO_URI=<connection-string>` (must be configured; in-memory fallback is refused).
  - Target database must point to `localhost` or `127.0.0.1`. Remote databases (such as MongoDB Atlas) are strictly refused unless `ALLOW_REMOTE_DEMO_SEED=true` is also explicitly set.
- **Security**: The script never prints or logs the URI, host, or password.
- **Idempotency**: Safely creates the user when absent using `User.create` (default placement: `Accounting`). Never overwrites or resets existing accounts, passwords, roles, or device registrations. Duplicate key error (`11000`) and concurrency collisions are treated cleanly as skipped.
- **Note on Existing Database Records**: `seedDatabase()` (`npm run seed --prefix backend`) only creates missing users and never overwrites existing database accounts, so existing MongoDB records keep their previous department values until reviewed or updated manually.

### 3. Repository & Environment Safety (Phase 5C)
- `.gitignore` is hardened against sensitive files:
  - Backup files: `*.bak`, `*.backup`, `.expo-backup/`.
  - Environment files: `.env`, `.env.*`.
  - Example templates tracked: `!.env.example`, `!**/.env.example`.
- Secrets must never be committed or logged.

### 4. Units, Roles, and AO Approval Workflow

#### Units & Roles ("Admin Office" Unit vs "AO" Role)
- **Roles**: `faculty`, `staff`, `hod`, `ao`, `storekeeper`, `admin`.
- **Units** (exact case-sensitive strings via `GET /api/units`):
  - **Academic** (`hasHod: true`): `CSE`, `AIDS`, `AIML`, `BioTech`, `MECH`, `CCE`, `ECE`, `VLSI`, `CSBS`.
  - **Non-Academic** (`hasHod: false`): `Library`, `Accounting`, `Admin Office`.
- **Important distinction**: **`Admin Office`** is a *non-academic unit* where staff belong and submit requests. **`AO`** is the *Administrative Officer role* responsible for second-stage approval (and direct approval for non-academic units or when an academic HOD is unavailable/absent). Do not confuse the two.
- Each academic unit permits at most one active `hod` (`409` on conflict). `ao`, `storekeeper`, and `admin` store empty placement (`department: ''`, `departments: []`).

#### Workflow Diagram (Text)
```
New Indent (REQUESTED)
  |-- Academic Unit & Available Active HOD exists
  |     +--> [HOD Review] --(hod-approve)--> HOD_APPROVED --(ao-approve)--> APPROVED --(issue)--> ISSUED
  |                      \-(hod-reject)---> REJECTED
  |
  |-- Non-Academic Unit (Library, Accounting, Admin Office)
  |   OR Academic Unit with Unavailable / Absent Active HOD
  |     +--> [AO Direct Review] --(ao-approve)--> APPROVED --(issue)--> ISSUED
  |                              \-(ao-reject)---> REJECTED
  |
  +-- Cancel (requester/admin from REQUESTED, HOD_APPROVED, or APPROVED) --> CANCELLED
```

#### HOD Availability
- HODs toggle their availability via `PATCH /api/users/me/availability` (`{ "available": boolean }`).
- Admins can toggle an HOD's availability via `PATCH /api/users/:id/availability`.
- Unchanged values return `200` without creating duplicate audit entries or notifications. When all active HODs of an academic unit are unavailable (or none exist), `AO` can review and approve those `REQUESTED` indents directly.

#### Notifications
- In-app notifications are persisted per user (`GET /api/notifications`, `GET /api/notifications/unread-count`, `PATCH /api/notifications/:id/read`, `PATCH /api/notifications/read-all`).
- Triggers cover new indent creation, HOD approval, AO approval, rejection (HOD or AO stage), issue completion, and HOD availability changes. Actors are never notified about actions they performed themselves, and if no active `ao` exists, AO notifications fall back to active `admin` accounts.

#### Department Mismatch Audit Script (Read-Only)
To inspect legacy or mismatched department data in MongoDB without modifying any records:
```bash
npm run report:departments --prefix backend
```
This read-only utility connects to the configured database using `.lean()` projections excluding `passwordHash` and `email`, prints the six audit sections (invalid user departments with unit suggestions, invalid HOD placements, duplicate/missing active HODs, faculty/staff without valid units, and invalid indent departments grouped by department/status with in-flight flags), and exits cleanly without performing any writes.

### 5. Password Policy & Mandatory First-Login Enforcement
- **Password Policy** (`POST /api/auth/change-password` / `POST /api/change-password`):
  - Accepts `oldPassword` (or `currentPassword`) and `newPassword` for the authenticated user (`protect`).
  - Requires current password verification before changing.
  - Enforces **12–128 characters**, non-blank input, and at least one uppercase letter, lowercase letter, digit, and special character.
  - Rejects password reuse (`newPassword` matching existing `passwordHash`) and blocks setting `Password@123` for accounts with `mustChangePassword: true`.
  - Sets `mustChangePassword: false`, updates `passwordChangedAt`, increments `tokenVersion` (invalidating previously issued JWT sessions across devices while preserving registered devices), and returns a fresh rotated `token`.
- **Login & Session Flag**: `POST /api/auth/login` and `GET /api/me` (`GET /api/auth/me`) expose `mustChangePassword` without leaking `passwordHash` or `tokenVersion`.
- **Feature Flag (`ENFORCE_MUST_CHANGE_PASSWORD=false` by default)**:
  - Kept disabled by default so mobile/web clients without forced-change UI are not locked out.
  - When set to `true`, users with `mustChangePassword: true` can access only `GET /api/me` (`/api/auth/me`), `POST /api/change-password` (`/api/auth/change-password`), and `POST /api/logout` (`/api/auth/logout`); protected business routes return `403 { message, code: "MUST_CHANGE_PASSWORD" }`.
- **Safe Activation Sequence**:
  1. Mobile app (Person A) & Admin Web clients read `user.mustChangePassword` on login/`/me` and guide users through `POST /api/auth/change-password`, updating their stored Bearer token cleanly.
  2. Verify end-to-end on staging/test accounts that `mustChangePassword: true` users can change passwords and immediately resume normal access.
  3. Set `ENFORCE_MUST_CHANGE_PASSWORD=true` on the backend server environment and restart the backend.
