# slotCare — Outpatient Appointment Scheduling Demo

slotCare is a full-stack JavaScript MERN application demonstrating reliable outpatient clinic scheduling, atomic slot reservation, role-based access control, idempotent mutations, raw-body signed Razorpay webhooks, validated Cloudinary uploads, append-only audit logging, rolling slot renewal, and post-consultation documentation across three independent workspaces:

- **`backend/`** — Express 5 + Mongoose 9 REST API (`/api/v1`) with Zod v4 validation, Pino v10 redacted logging, Helmet v9, strict CORS, rate limits, MongoDB transactions, memory-only Multer + Cloudinary image uploads, background rolling slot renewal, and Vitest v5 + `MongoMemoryReplSet` integration tests.
- **`frontend/`** — Patient React 19 / Vite SPA (Clinical Blue `#1D4ED8` SaaS theme on Tailwind v4) for discovery, server-computed UTC slots, atomic hold booking, Razorpay Checkout handoff, cancel/reschedule, notifications, read-only prescriptions, structured profile editing, and multipart avatar upload.
- **`admin/`** — Combined Admin & Doctor React 19 / Vite portal (Clinical Blue `#1D4ED8` SaaS theme on Tailwind v3.4.19) with role-isolated navigation, `sessionStorage` Bearer auth, doctor lifecycle management, clinic-wide appointment ledger, availability toggling, analytics, audit logs, consultation workflows, and schedule editing.

---

## Truthful Boundaries

- **Synthetic demo data only:** All accounts, doctors, slots, appointments, payments, notes, and prescriptions are synthetic fixtures. Real patient data must never be used.
- **Not a clinical or diagnostic system:** slotCare is a scheduling and visit-documentation demonstration. It is not a medical device and performs no diagnosis, triage, prescribing recommendations, or emergency care.
- **No compliance claims:** Security controls improve engineering quality but do **not** make this project compliant with HIPAA, DPDP, GDPR, or any other medical/privacy regulation.
- **Sandbox-first payments:** Razorpay runs in test/sandbox mode. Hold durations (`HOLD_MINUTES`), cancellation windows (`CANCELLATION_WINDOW_MINUTES`), and the 15-minute no-show grace period are configurable/demo business policies, not legal or medical rules.
- **AI strictly deferred to P1:** No AI code ships in P0. Any future P1 symptom-to-specialty helper would remain non-diagnostic with zero booking/payment/prescription action authority.
- **Repository URL:** `https://github.com/s4chin-coder/slotcare` (GitHub Actions CI configured in `.github/workflows/ci.yml`).

See [docs/architecture-and-threat-model.md](docs/architecture-and-threat-model.md) for the full threat model and risk register.

---

## Tech Stack & Installed Versions

- **Runtime:** Node.js **22.x** (`"engines": { "node": "22.x" }` in all three `package.json` manifests; local verified `v22.12.0`).
- **Backend (`backend/`):** Express `5.2.1` (`^5.2.1`), Mongoose `9.13.6` (`^9.0.2`), Zod `4.6.7` (`^4.6.7`), Pino `10.4.0` (`^10.4.0`), `pino-http` `11.0.0`, Helmet `9.0.0`, `express-rate-limit` `8.7.6`, `bcrypt` `6.0.0`, `jsonwebtoken` `9.0.3`, `multer` `2.5.0` (`^2.0.2`), `nodemailer` `^11.2.0`, Cloudinary `2.8.0`, Razorpay `2.9.6`, `cors` `2.8.5`, `dotenv` `17.2.3`, `validator` `13.15.26`.
- **Patient App (`frontend/`):** React `19.2.0`, `react-dom` `19.2.0`, `react-router-dom` `7.18.8`, Axios `1.23.0`, `lucide-react` `1.96.0`, `react-toastify` `11.0.5`, Tailwind CSS `4.3.5` + `@tailwindcss/vite` `4.3.5`, `vite` overridden to `npm:rolldown-vite@7.1.14`, ESLint `9.36.0`.
- **Admin & Doctor Portal (`admin/`):** React `19.2.3`, `react-dom` `19.2.3`, `react-router-dom` `7.18.8`, Axios `1.23.0`, `lucide-react` `1.96.0`, `react-toastify` `11.0.5`, Tailwind CSS `3.4.19` (via PostCSS), Vite `7.3.8`, ESLint `9.39.2`.
- **Testing (`backend/` devDependencies):** Vitest `5.1.2`, Supertest `7.3.2`, `mongodb-memory-server` `12.1.0` (`MongoMemoryReplSet` with WiredTiger), `nodemon` `3.1.11`.

*(All three apps use the unified Clinical Blue `#1D4ED8` SaaS palette, `#F1F5F9` canvas, `#FFFFFF` cards with `border-slate-300/80`, strong `#0F172A`/`#334155`/`#475569` ink contrast, and `focus-visible:ring-blue-600/50` rings. `frontend/` keeps Tailwind v4 `@theme`; `admin/` keeps Tailwind v3.4.19 `tailwind.config.js`.)*

---

## What Works End-to-End (Role-by-Role)

### Patient (`frontend/` — `sessionStorage` key `'token'`)
- Browse, search, filter, and sort active public doctors (`GET /api/v1/doctors`).
- View doctor profiles and live server-computed UTC slots (`GET /api/v1/doctors/:doctorId/slots`), skipping slot fetches cleanly when `acceptingBookings === false`.
- Atomically hold a slot (`POST /api/v1/appointments` with `Idempotency-Key`), create a Razorpay order (`POST /api/v1/payments/orders`), and launch Razorpay Checkout with honest `"Payment submitted — awaiting server verification."` messaging (never confirming payment client-side).
- Reschedule (`POST /api/v1/appointments/:appointmentId/reschedule` with `Idempotency-Key`), cancel (`POST /api/v1/appointments/:appointmentId/cancel` honoring `CANCELLATION_WINDOW_MINUTES`), view read-only prescriptions (`GET /api/v1/clinic/appointments/:appointmentId/prescription`), and manage unread notifications (`GET /api/v1/notifications`, `PATCH /api/v1/notifications/:notificationId/read`).
- Edit structured profile fields (`PATCH /api/v1/auth/me` — ignores privileged/image fields) and upload or replace profile photo (`PATCH /api/v1/auth/me/avatar`, JPEG/PNG/WebP, max 2 MB, client preview with `URL.createObjectURL`/`revokeObjectURL`, initials fallback, reflected immediately in `MyProfile.jsx` and `Navbar.jsx` and persisted via `GET /api/v1/auth/me`).
- **Waitlist & Email Notifications (`Appointment.jsx`, `Waitlist.jsx`, `Navbar.jsx`):**
  - On any accepting doctor's profile page, pick a date within the next 60 days (in the doctor's IANA timezone). When zero future `AVAILABLE` slots exist on that date, join the FIFO waitlist (`POST /api/v1/waitlist`).
  - Manage entries on `/waitlist` (`GET /api/v1/waitlist/me`) with status filters, pagination, `?offer=<entryId>` deep-link highlighting (logged-out visitors redirect to `/login?next=...` with open-redirect validation and return after sign-in), live display-only countdown to `offerExpiresAt` (auto-refreshes once on expiry; server enforces expiry authoritatively), **`Claim & pay`** (`POST /api/v1/waitlist/:entryId/claim` with `Idempotency-Key` + existing Razorpay Checkout flow), and **`Leave waitlist`** (with confirmation modal when holding an active offer).
  - Click `WAITLIST_OFFERED` rows in the `Navbar.jsx` notification bell to mark read and jump directly to `/waitlist?offer=<entryId>` (only safe `/waitlist*` relative paths are navigated).

### Doctor (`admin/` — `sessionStorage` key `'dToken'`)
- Role-isolated login (`POST /api/v1/auth/doctor/login`; clears conflicting `'aToken'`).
- Live analytics dashboard (`GET /api/v1/clinic/doctor/analytics`).
- Appointment queue (`GET /api/v1/appointments/doctor`): complete visit with optional prescription / early completion override (`POST /api/v1/clinic/appointments/:appointmentId/complete`), issue revisioned prescription (`POST /api/v1/clinic/appointments/:appointmentId/prescription`), mark no-show after 15-minute grace period (`POST /api/v1/clinic/appointments/:appointmentId/no-show`), or cancel with reason (`POST /api/v1/appointments/:appointmentId/cancel`).
- Edit weekly working hours, breaks, leave ranges, and IANA timezone (`PUT /api/v1/doctors/me/schedule`), triggering slot materialization and incrementing `scheduleVersion`.

### Admin (`admin/` — `sessionStorage` key `'aToken'`)
- Role-isolated login (`POST /api/v1/auth/admin/login`; clears conflicting `'dToken'`).
- Live KPI analytics (`GET /api/v1/clinic/admin/analytics`) and paginated append-only audit log table (`GET /api/v1/clinic/admin/audit-events`).
- **Add Doctor** (`AddDoctor.jsx` → `POST /api/v1/clinic/admin/doctors`): multipart upload (`image` field, JPEG/PNG/WebP, ≤ 2 MB, magic-byte checked) creating doctor login (`role: 'DOCTOR'`, bcrypt cost 12, `tokenVersion: 1`), v1 clinic profile, and initial 60-day rolling UTC slots inside a MongoDB transaction (rolls back Cloudinary asset on DB error; emits `DOCTOR_CREATED`).
- **Edit Doctor** (`DoctorsList.jsx` → `PATCH /api/v1/clinic/admin/doctors/:doctorId`): updates allow-listed profile fields and optional replacement image (best-effort cleanup of old Cloudinary asset; rejects privileged fields; emits `DOCTOR_UPDATED`).
- **Toggle Availability** (`DoctorsList.jsx` → `PATCH /api/v1/clinic/admin/doctors/:doctorId/availability`): toggles `acceptingBookings` on/off independently of login and schedule. Turning off immediately blocks new holds and reschedules into that doctor's slots with `409 DOCTOR_NOT_ACCEPTING_BOOKINGS` while keeping login working, existing `AVAILABLE` slots intact, and existing `HELD`/`CONFIRMED`/`COMPLETED` visits untouched. Soft-deleted doctors return `409 DOCTOR_ALREADY_REMOVED`; disabled accounts return `409 DOCTOR_INACTIVE`. Emits `DOCTOR_AVAILABILITY_UPDATED`.
- **Soft-Delete Doctor** (`DoctorsList.jsx` → `DELETE /api/v1/clinic/admin/doctors/:doctorId`): transactional soft-delete preserving history — disables login (`active: false`, `acceptingBookings: false`, `deletedAt`, bumps `tokenVersion`), marks future `AVAILABLE` and linked slots `BLOCKED`, cancels future `HELD`/`CONFIRMED` visits (unsetting `activeReservationKey`), transitions paid future visits & linked `CAPTURED` payments to `REFUND_PENDING`, counts `unresolvedPastConfirmedCount` without altering past records, inserts deduplicated patient `Notification` rows, emits redacted `DOCTOR_SOFT_DELETED`, and returns `409 DOCTOR_ALREADY_REMOVED` on repeat delete. Late Razorpay `payment.captured` webhooks for cancelled holds route to `REFUND_PENDING` without confirming visits.
- **All Appointments** (`AllAppointments.jsx` → `GET /api/v1/clinic/admin/appointments`): read-only clinic-wide ledger with URL-synced server-side pagination (`limit <= 50`), filters (`status`, `paymentStatus`, `doctorId`, `patientId`, `from`, `to`, ReDoS-safe escaped search `q`), allow-listed sort (`slot_desc`, `slot_asc`, `newest`, `oldest`), inclusion of soft-deleted doctors' history, clear `REFUND_PENDING` visibility, and privacy exclusions (no clinical notes, prescriptions/medicines, `passwordHash`, `tokenVersion`, raw `idempotencyKey`, or raw webhook payloads).

---

## Background Jobs & Key Invariants

- **Rolling Slot Renewal ([`backend/jobs/slotRenewalJob.js`](backend/jobs/slotRenewalJob.js)):** Started in `backend/server.js` right after MongoDB connects (never inside `createApp()`, so tests remain side-effect-free). Runs once on startup and every 24 hours (`DEFAULT_SLOT_RENEWAL_INTERVAL_MS = 86_400_000`, `.unref()` timer stopped cleanly on `SIGINT`/`SIGTERM`). Queries `{ active: true, deletedAt: null }` (skips soft-deleted and inactive doctors; **continues extending paused `acceptingBookings: false` doctors** so resuming reveals an up-to-date calendar without enabling bookings). Calls `materializeDoctorSlots(..., { insertOnly: true })` over `DEFAULT_HORIZON_DAYS = 60` using `$setOnInsert` only — never overwrites or deletes existing `AVAILABLE`, `HELD`, `BOOKED`, or `BLOCKED` slots. Single-flight overlap guarded and per-doctor failure isolated with zero PII logged. Also runnable via CLI (`node backend/jobs/slotRenewalJob.js`).
- **Expired-Hold Sweeper ([`backend/jobs/releaseExpiredHolds.js`](backend/jobs/releaseExpiredHolds.js)):** Explicitly **non-authoritative** operational tidiness job (CLI-runnable). Cancels unpaid expired `HELD` appointments inside a transaction and calls `waitlistService.offerFreedSlotTx` directly (never flipping to `AVAILABLE` first). Booking correctness does not depend on it because `appointmentService.reserveSlotAtomically` reclaims expired `HELD` slots conditionally inside the booking transaction.
- **Waitlist Catch-Up & Email Outbox Job ([`backend/jobs/waitlistJob.js`](backend/jobs/waitlistJob.js), [`backend/services/waitlistEmailDispatcher.js`](backend/services/waitlistEmailDispatcher.js), [`backend/services/emailSender.js`](backend/services/emailSender.js)):** Started in `backend/server.js` after MongoDB connects (never inside `createApp()`), running once immediately on startup (catch-up) and every `WAITLIST_SWEEP_INTERVAL_SECONDS` (default `60s`, `.unref()` timer stopped cleanly on `SIGINT`/`SIGTERM`). Single-flight guarded, executing 3 sequential phases with independent error isolation:
  1. Release unpaid expired `HELD` appointments (`releaseExpiredHolds`) → directly `OFFERED` (or `AVAILABLE` if nobody waiting)
  2. Expire overdue `OFFERED` waitlist entries (`expireAndAdvanceWaitlistOffers`) → advance FIFO or return to `AVAILABLE`
  3. Dispatch due `PENDING` `WAITLIST_OFFERED` emails strictly **outside** MongoDB transactions via the pluggable `{ enabled, from, send }` `emailSender` (Nodemailer SMTP; cleanly disabled with `emailEnabled: false` when `SMTP_HOST` or `EMAIL_FROM` is blank)
  - Uses atomic `PENDING` / expired-`SENDING` claims (5-minute lease recovery; exhausted stale leases move to `FAILED`), freshness/eligibility checks (`SKIPPED` for claimed/left/expired offers or unavailable doctors/recipients), exponential backoff (`min(base * 2^(attempt-1), 1h)`) up to `WAITLIST_EMAIL_MAX_ATTEMPTS`, deterministic `messageId`, HTML escaping, CRLF header stripping, error/email/credential redaction, and safe non-token `${FRONTEND_BASE_URL}/waitlist?offer=<entryId>` links.
- **Canonical State Enums ([`backend/constants/appointmentStates.js`](backend/constants/appointmentStates.js), [`backend/models/paymentModel.js`](backend/models/paymentModel.js), [`backend/models/notificationModel.js`](backend/models/notificationModel.js)):**
  - Slot: `AVAILABLE`, `HELD`, `OFFERED`, `BOOKED`, `BLOCKED`
  - Waitlist entry: `WAITING`, `OFFERED`, `CLAIMED`, `LEFT`, `EXPIRED`, `CANCELLED_DOCTOR_REMOVED`
  - Appointment: `HELD`, `CONFIRMED`, `COMPLETED`, `CANCELLED`, `NO_SHOW`
  - Appointment paymentStatus: `NOT_REQUIRED`, `PENDING`, `PAID`, `REFUND_PENDING`, `REFUNDED`
  - Payment record status: `CREATED`, `CAPTURED`, `FAILED`, `REFUND_PENDING`, `REFUNDED`
  - Notification `emailDeliveryStatus`: `NOT_REQUESTED`, `PENDING`, `SENDING`, `SENT`, `FAILED`, `SKIPPED`, `DEAD_LETTER`
- **Image Upload Pipeline:** Memory-only Multer (`2 MB` max, `1` file, `image` field, allow-listed `image/jpeg`, `image/png`, `image/webp` + magic-byte check; `LIMIT_FILE_SIZE` → `413`, `LIMIT_FILE_COUNT`/`LIMIT_UNEXPECTED_FILE` → `400`, invalid MIME/magic bytes/missing file → `422`). Cloudinary uploads use UUID public IDs (never `file.originalname`) under `slotcare/doctors` (Task 1) and `slotcare/patients` (Task 5). Internal `profileImagePublicId` is `select: false` and stripped on `toJSON`/`toObject`. Best-effort cleanup deletes newly uploaded assets on DB failure/miss and old assets after replacement without failing the `200` response.
- **Auth & Middleware Order (`backend/app.js`):** Pino redacted logging → Helmet → strict CORS (no wildcards; HTTPS-only in production) → general rate limit (300/15 min, skips `/api/v1/health`) → **raw-body Razorpay webhook (`express.raw`) BEFORE `express.json({ limit: '100kb' })`** → versioned `/api/v1` routers → 404 → centralized safe error handler emitting `{ code, message, requestId, fieldErrors? }`.

---

## API Reference (`/api/v1`)

| Method | Path | Auth / Role | Purpose |
| --- | --- | --- | --- |
| `GET` | `/api/v1/health` | Public | Liveness probe |
| `GET` | `/api/v1/readiness` | Public | Readiness probe (`200` connected, `503` otherwise) |
| `POST` | `/api/v1/auth/register` | Public (rate limited) | Register `PATIENT` (client `role` stripped) |
| `POST` | `/api/v1/auth/login` | Public (rate limited) | Patient login (15m Bearer JWT) |
| `POST` | `/api/v1/auth/doctor/login` | Public (rate limited) | Doctor login (15m Bearer JWT) |
| `POST` | `/api/v1/auth/admin/login` | Public (rate limited) | Admin login (15m Bearer JWT) |
| `GET` | `/api/v1/auth/demo-config` | Public | Returns `{ enabled, roles }` for optional one-click sandbox login (no emails/secrets) |
| `POST` | `/api/v1/auth/demo-login` | Public (rate limited) | Env-gated (`DEMO_LOGIN_ENABLED=true`) role-scoped JWT login + `DEMO_LOGIN_ISSUED` audit |
| `GET` | `/api/v1/auth/me` | Any active role | Fetch safe active account projection |
| `PATCH` | `/api/v1/auth/me` | `PATIENT` | Update structured profile fields (strips privileged/image fields) |
| `PATCH` | `/api/v1/auth/me/avatar` | `PATIENT` | Upload/replace avatar (`multipart/form-data`, field `image`, ≤ 2 MB); emits `PATIENT_AVATAR_UPDATED` |
| `GET` | `/api/v1/doctors` | Public | List/search/filter/sort active non-deleted doctors |
| `GET` | `/api/v1/doctors/:doctorId` | Public | Public doctor profile (no private/auth fields) |
| `GET` | `/api/v1/doctors/:doctorId/slots` | Public | Server-computed available UTC slots (max 30-day browse window) |
| `PUT` | `/api/v1/doctors/me/schedule` | `DOCTOR` | Update weekly schedule/breaks/leave/timezone & materialize slots |
| `GET` | `/api/v1/appointments/mine` | `PATIENT` | Paginated patient appointments |
| `GET` | `/api/v1/appointments/doctor` | `DOCTOR` | Paginated assigned doctor appointments |
| `POST` | `/api/v1/appointments` | `PATIENT` + `Idempotency-Key` | Atomic slot hold (server-computed fee; lazy expired-hold reclaim) |
| `GET` | `/api/v1/appointments/:appointmentId` | Owner / Assigned / `ADMIN` | Appointment detail |
| `POST` | `/api/v1/appointments/:appointmentId/cancel` | `PATIENT`/`DOCTOR`/`ADMIN` | Cancel appointment (optional `Idempotency-Key`; 120m patient window) |
| `POST` | `/api/v1/appointments/:appointmentId/reschedule` | `PATIENT` + `Idempotency-Key` | Atomic swap to target slot (old untouched on conflict) |
| `POST` | `/api/v1/payments/orders` | `PATIENT` | Create or reuse Razorpay order for held appointment |
| `POST` | `/api/v1/payments/razorpay/verify` | `PATIENT` (rate limited) | Server-verified Checkout payment confirmation (constant-time HMAC-SHA256 + Razorpay API fetch inside shared atomic tx; returns `200`, `202 pending_capture`, `400`, `404`, `409`, `502`) |
| `POST` | `/api/v1/payments/razorpay/webhook` | Raw-body HMAC-SHA256 | Authoritative payment confirmation / late-payment `REFUND_PENDING` guard (reconciles closed-tab or network-drop payments) |
| `GET` | `/api/v1/notifications` | Any active role | List user notifications + `unreadCount` |
| `PATCH` | `/api/v1/notifications/:notificationId/read` | Owner | Mark notification read |
| `POST` | `/api/v1/waitlist` | `PATIENT` | Join FIFO waitlist for `(doctorId, YYYY-MM-DD)` in doctor's IANA timezone when 0 open slots exist |
| `GET` | `/api/v1/waitlist/me` | `PATIENT` | Paginated patient waitlist entries (optional `status` filter) with safe doctor summary |
| `DELETE` | `/api/v1/waitlist/:entryId` | `PATIENT` | Leave waitlist (cascades immediately to next eligible patient if currently `OFFERED`) |
| `POST` | `/api/v1/waitlist/:entryId/claim` | `PATIENT` + `Idempotency-Key` | Claim active offer atomically into `HELD` appointment + Razorpay order (enforces expiry at claim time) |
| `POST` | `/api/v1/clinic/appointments/:appointmentId/complete` | `DOCTOR` | Complete visit (optional prescription / audited early override) |
| `POST` | `/api/v1/clinic/appointments/:appointmentId/no-show` | `DOCTOR` | Mark no-show after 15-minute grace period |
| `POST` | `/api/v1/clinic/appointments/:appointmentId/prescription` | `DOCTOR` | Issue/revise prescription (max 25 medicines) |
| `GET` | `/api/v1/clinic/appointments/:appointmentId/prescription` | Owner / Assigned / `ADMIN` | Read prescription summary |
| `GET` | `/api/v1/clinic/doctor/analytics` | `DOCTOR` | Doctor `.aggregate()` analytics (`from`/`to` UTC, max 366 days) |
| `GET` | `/api/v1/clinic/admin/analytics` | `ADMIN` | Admin `.aggregate()` analytics (`from`/`to` UTC, max 366 days) |
| `GET` | `/api/v1/clinic/admin/appointments` | `ADMIN` | Clinic-wide paginated/filterable read-only ledger (incl. deleted doctors & `REFUND_PENDING`) |
| `GET` | `/api/v1/clinic/admin/audit-events` | `ADMIN` | Paginated append-only redacted audit logs |
| `GET` | `/api/v1/clinic/admin/doctors` | `ADMIN` | Paginated doctor list (`includeDeleted`, `q`, `speciality`) |
| `POST` | `/api/v1/clinic/admin/doctors` | `ADMIN` | Multipart create doctor + login + 60-day UTC slots |
| `PATCH` | `/api/v1/clinic/admin/doctors/:doctorId` | `ADMIN` | Edit allow-listed doctor fields + optional replacement image |
| `PATCH` | `/api/v1/clinic/admin/doctors/:doctorId/availability` | `ADMIN` | Toggle `acceptingBookings` on/off |
| `DELETE` | `/api/v1/clinic/admin/doctors/:doctorId` | `ADMIN` | Transactional soft-delete (preserves history, revokes login, queues `REFUND_PENDING`) |

---

## Environment Variables (Names Only)

Copy placeholders from [`.env.example`](.env.example). Never commit real `.env` files, and never prefix secrets with `VITE_`.

| Workspace | Variables |
| --- | --- |
| `backend/` (`applicationConfig.js`) | Required: `NODE_ENV`, `PORT`, `MONGODB_URI` (include explicit DB name, e.g. `/slotcare`), `JWT_SECRET` (min 32 chars in production, 16 in dev/test), `JWT_ISSUER`, `JWT_AUDIENCE`, `CORS_ALLOWED_ORIGINS` (exact comma-separated origins; HTTPS-only in prod; no wildcards), `CLOUDINARY_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_SECRET_KEY`, `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`. Defaults/optional: `APP_TIMEZONE` (`Asia/Kolkata`), `HOLD_MINUTES` (`10`), `CANCELLATION_WINDOW_MINUTES` (`120`), `WAITLIST_OFFER_TTL_MINUTES` (`30`), `SMTP_HOST`, `SMTP_PORT` (`587`), `SMTP_SECURE` (`false`), `SMTP_USER`, `SMTP_PASS`, `EMAIL_FROM`, `FRONTEND_BASE_URL` (optional patient app origin for `/waitlist?offer=<entryId>` links), `WAITLIST_EMAIL_MAX_ATTEMPTS` (`5`), `WAITLIST_EMAIL_RETRY_BASE_SECONDS` (`60`), `WAITLIST_SWEEP_INTERVAL_SECONDS` (`60`), `LOG_LEVEL` (`info`), `TRUST_PROXY` (`1` in prod, `false` otherwise), `DEMO_LOGIN_ENABLED` (`false`), `DEMO_ADMIN_EMAIL`, `DEMO_DOCTOR_EMAIL` (optional; blank picks first active, non-deleted, accepting `*.demo@slotcare.example` doctor), `DEMO_PATIENT_EMAIL`, `DEMO_PROTECT_SHARED_DOCTORS` (`false`). Dev-only seed script: `SEED_ADMIN_PASSWORD`, `SEED_DEMO_PASSWORD`. |
| `frontend/` | `VITE_API_BASE_URL` (normalized, no trailing slash, no localhost fallback), `VITE_RAZORPAY_KEY_ID` (publishable test key only) |
| `admin/` | `VITE_API_BASE_URL` (normalized, no trailing slash, no localhost fallback) |

---

## Local Setup, Scripts & Testing

Install dependencies in each workspace (strictly without `--force`):

```powershell
npm --prefix backend install
npm --prefix frontend install
npm --prefix admin install
```

Run the 3 dev servers:

```powershell
npm --prefix backend run dev
npm --prefix frontend run dev
npm --prefix admin run dev
```

Developer scripts (all **refuse `NODE_ENV=production`**):

```powershell
# Idempotent synthetic demo seed (requires SEED_ADMIN_PASSWORD & SEED_DEMO_PASSWORD, 8+ chars, <=72 UTF-8 bytes)
npm --prefix backend run seed

# Sign & POST a synthetic Razorpay webhook against your local API
node backend/scripts/simulateRazorpayWebhook.js --url <webhook-url> --order-id <order_id> --amount <minor_units>

# Dev-only legacy doctor backfill (dry-run by default; upgrades old tutorial docs missing v1 fields)
node backend/scripts/migrateLegacyDoctors.js --dry-run
node backend/scripts/migrateLegacyDoctors.js --apply
```

Run the full backend `MongoMemoryReplSet` integration suite (invoke Vitest directly so `--hookTimeout` / `--testTimeout` forward cleanly; run solo without concurrent builds):

```powershell
Push-Location backend; npx vitest run tests/integration --hookTimeout=120000 --testTimeout=30000; Pop-Location
```

Run lint and production builds:

```powershell
npm --prefix frontend run lint
npm --prefix frontend run build
npm --prefix admin run lint
npm --prefix admin run build
```

---

## Verification & Security Status

Latest verified results across the current repository state:

- **Syntax & config:** `node --check` passed on all active backend files (`backend/app.js`, `backend/server.js`, `seed.js`, `simulateRazorpayWebhook.js`, config, controllers, services, jobs, routes, middlewares, models, validators); silent `loadConfig()` passes (`ok: true`, `demoLoginEnabled: true`, `demoProtectSharedDoctors: true`).
- **Backend integration suites (`npx vitest run tests/integration --hookTimeout=120000 --testTimeout=30000`):** **10 passed (10) test files, 57 passed (57) tests** in `28.24s`:
  - `patientAvatarUpload.test.js`: 4/4 (`3407ms`)
  - `adminAppointments.test.js`: 4/4 (`4079ms`) — includes legacy malformed-doc regression guard
  - `doctorAvailabilityToggle.test.js`: 2/2 (`4720ms`)
  - `paymentVerify.test.js`: 8/8 (`6403ms`)
  - `demoLogin.test.js`: 4/4 (`7071ms`)
  - `slotRenewalJob.test.js`: 6/6 (`7909ms`)
  - `waitlistEmailAndJob.test.js`: 8/8 (`8844ms`)
  - `waitlist.test.js`: 6/6 (`9945ms`)
  - `adminDoctors.test.js`: 4/4 (`10807ms`)
  - `coreBookingPayment.test.js`: 11/11 (`17411ms`)
- **Lint & production builds:**
  - `frontend`: ESLint **0 errors / 0 warnings**; `vite build` (`rolldown-vite v7.1.14`, `2368 modules`) in `2.21s` (`index-Cl9TeYj8.css 59.57 kB`, `index-BL-7yY26.js 513.17 kB`; Vite reports a non-fatal chunk-size >500 kB warning).
  - `admin`: ESLint **0 errors / 0 warnings**; `vite build` (`vite v7.3.8`, `2341 modules`) in `17.70s` (`index-C6MWpw_q.css 26.50 kB`, `index-B6WV8xCa.js 476.18 kB`).
- **Payment verification strategy:** Checkout verification (`POST /api/v1/payments/razorpay/verify`) validates constant-time HMAC-SHA256 (`order_id|payment_id`) **plus** a server-to-server Razorpay API fetch (`GET /v1/payments/:id`) inside the exact same MongoDB atomic confirmation transaction as the webhook (`POST /api/v1/payments/razorpay/webhook`). The raw-body webhook stays mounted before `express.json()` as the authoritative reconciliation path for closed-tab or network-drop payments.
- **`npm audit` (read-only verification with `nodemailer ^11.2.0`, zero `--force`):**
  - `backend`: **0** runtime (`--omit=dev`), **0** full
  - `frontend`: **0** runtime (`--omit=dev`), **0** full (`tar` eliminated via Tailwind v4.3.5)
  - `admin`: **0** runtime (`--omit=dev`), **0** full

### Optional Public Demo Login (Env-Gated, Zero Hardcoded Passwords)

Rather than committing demo passwords into frontend bundles or documentation, slotCare supports opt-in one-click demo access strictly disabled by default (`DEMO_LOGIN_ENABLED=false`). When enabled on a public sandbox, `GET /api/v1/auth/demo-config` returns only `{ enabled, roles }` (zero emails or secrets) and `POST /api/v1/auth/demo-login` (`{ role: 'PATIENT' | 'DOCTOR' | 'ADMIN' }`, rate-limited) issues a real role-scoped 15-minute JWT via the existing signer and emits a redacted `DEMO_LOGIN_ISSUED` audit event. Setting `DEMO_PROTECT_SHARED_DOCTORS=true` blocks deleting shared `*.demo@slotcare.example` doctors (`403 DEMO_ACTION_RESTRICTED`) while still allowing edits, pausing/resuming, and deleting newly added non-demo doctors.

---

## Deployment Checklist (Manifests Included)

- **Backend (Render):** [`render.yaml`](render.yaml) (`runtime: node`, `NODE_VERSION: 22.12.0`, `rootDir: backend`, `buildCommand: npm ci`, `startCommand: npm start`, `healthCheckPath: /api/v1/health`). Set all `sync: false` secrets in Render.
- **Database (MongoDB Atlas):** Replica set required for multi-document transactions. Provide a full `MONGODB_URI` including the explicit database name.
- **Frontends (two Vercel projects):** [`frontend/vercel.json`](frontend/vercel.json) and [`admin/vercel.json`](admin/vercel.json) rewrite `/(.*) -> /index.html`. Set `VITE_API_BASE_URL` to the deployed HTTPS API origin (and publishable `VITE_RAZORPAY_KEY_ID` on `frontend/`).
- **CORS & Webhooks:** Set `CORS_ALLOWED_ORIGINS` to exact comma-separated HTTPS Vercel origins. Point Razorpay test webhooks to `/api/v1/payments/razorpay/webhook`.
- **Waitlist Email & Render Free SMTP Restriction:** Render Free web services block outbound SMTP ports `25`, `465`, and `587`. Nodemailer SMTP (`SMTP_*`, `EMAIL_FROM`, `FRONTEND_BASE_URL`) works on localhost (e.g., Mailpit), Mailtrap, and paid hosts. When SMTP is blank, the backend boots cleanly with `emailEnabled: false` and in-app waitlist offers/notifications still work; the pluggable `{ enabled, from, send }` interface allows dropping in an HTTPS email API transport (port `443`) later for free-tier cloud hosting.
- **Health Probes:** `GET /api/v1/health` (liveness) and `GET /api/v1/readiness` (`200` connected, `503` otherwise).

---

## Known Limitations & Deferred Roadmap

- **At-least-once SMTP crash window:** If the server crashes after SMTP accepts a message but before MongoDB persists `SENT`, the expired 5-minute lease triggers a retry using the same deterministic `messageId`.
- **Admin waitlist management UI:** No admin view/action for clinic-wide waitlist entries exists yet (soft-deleting a doctor already cancels active waitlist entries cleanly).
- **Refund execution:** Cancelled paid visits and soft-deleted doctors' future paid visits transition cleanly to `REFUND_PENDING`, but automated Razorpay Refund API calls and refund-webhook settlement are **not** yet implemented.
- **Read-only Admin All Appointments:** `AllAppointments.jsx` surfaces `REFUND_PENDING` clearly, with no admin cancel/refund action button yet.
- **Doctor filter cap:** The doctor dropdown in `AllAppointments.jsx` loads up to `250` doctors (`5` pages × `50` per page) and shows an honest notice if capped.
- **Patient avatar removal:** Upload and replace work (`PATCH /api/v1/auth/me/avatar`); no `DELETE /api/v1/auth/me/avatar` endpoint/button exists yet. Live uploads require valid `CLOUDINARY_*` credentials in `backend/.env`.
- **Multi-instance slot renewal:** Concurrent runs are already safe via the `{ doctorId: 1, startAt: 1 }` unique index and `$setOnInsert`, though scaled multi-replica deployments may later add a distributed leader lock or external cron trigger to avoid redundant scans.
- **Legacy unreferenced backend files removed:** The 8 unreferenced tutorial files (`controllers/{adminController,userController}.js`, `middlewares/{authAdmin,authDoctor,authUser}.js`, `routes/{adminRoute,doctorRoute,userRoute}.js`) were removed after confirming zero references across the repository.
- **P1 roadmap:** Git initialization/remote setup & CI workflow, SMTP email delivery, `HttpOnly` refresh-token rotation with CSRF/origin controls, server-generated PDF prescription export, Playwright E2E suite, and a bounded non-diagnostic AI symptom-to-specialty helper.

---

## Interview Walkthrough & Architecture Defense

### 1. 30-Second Project Pitch

> "slotCare is a MERN outpatient scheduling system I upgraded from a tutorial codebase into a concurrency-safe, API-versioned service. I replaced mutable doctor slot JSON and contradictory booleans with materialized UTC `AvailabilitySlot` records, atomic conditional reservations inside MongoDB transactions, a single appointment lifecycle enum, idempotency keys, append-only audits, validated Cloudinary uploads, rolling background slot renewal, server-verified Razorpay checkout + raw-body signed webhooks, and env-gated demo login. It's backed by 10 real `MongoMemoryReplSet` integration suites (57 tests) — including a 30-request concurrency race, waitlist FIFO/email outbox, soft-delete refund queueing, availability pausing, slot renewal, avatar rollback safety, payment verification interoperability, and demo login guards."

### 2. Five-Step End-to-End Flow

`Register -> Server Slots -> Atomic Hold -> Signed Webhook Confirm -> Consult/Audit`

1. **Register:** `POST /api/v1/auth/register` validates with Zod v4, hashes passwords with `bcrypt` cost 12, strips client `role`, and issues a 15-minute HS256 Bearer JWT stored in `sessionStorage`.
2. **Server Slots:** Doctors configure weekly hours/breaks/leave in their IANA timezone; `availabilityService` materializes UTC `AvailabilitySlot` documents, and `slotRenewalJob.js` keeps active/paused doctors extended 60 days ahead.
3. **Atomic Hold:** `POST /api/v1/appointments` requires an `Idempotency-Key`, verifies `acceptingBookings` (`409 DOCTOR_NOT_ACCEPTING_BOOKINGS`), computes fee/currency server-side, atomically claims `AVAILABLE` or expired `HELD` via `findOneAndUpdate`, and creates a `HELD` appointment transactionally.
4. **Signed Webhook Confirm:** Browser Razorpay callbacks never confirm payment. Only `POST /api/v1/payments/razorpay/webhook` (mounted with `express.raw()` before `express.json()`) verifies the HMAC-SHA256 signature timing-safely, checks order/amount/currency/hold expiry, confirms once, and upserts a deduplicated notification.
5. **Consult/Audit:** Assigned doctors complete visits, mark no-shows after the 15-minute grace period, and issue revisioned prescriptions under `/api/v1/clinic`; every mutation emits sanitized append-only `AuditEvent` records, and dashboards run MongoDB `.aggregate()` pipelines.

### 3. Five Key Architecture Trade-offs

| Trade-off | Choice Made | Why |
| --- | --- | --- |
| **Double-booking prevention** | Conditional `AvailabilitySlot.findOneAndUpdate` + partial unique `activeReservationKey` | Eliminates Redis/distributed locks for a single-database deployment while keeping database-enforced invariants. |
| **Lifecycle modeling** | Single `Appointment.status` enum + `ALLOWED_TRANSITIONS` map | Eliminates impossible flag combinations allowed by independent booleans. |
| **Payment authority** | Raw-body HMAC-verified Razorpay webhook | Browser callbacks can be spoofed, dropped, or closed mid-checkout; webhooks provide server-to-server verification. |
| **Notification delivery** | MongoDB `Notification` outbox (`dedupeKey` upsert) | Reliable, atomic, and demoable inside the same transaction without operating Kafka or external SMTP in P0. |
| **Auth token storage** | 15-min `sessionStorage` Bearer JWT (P0) vs. cross-origin `HttpOnly` refresh cookies (P1) | Survives same-tab F5 refresh and clears on tab close without cross-origin CSRF complexity; XSS risk is mitigated via short expiry, `tokenVersion`, CSP, escaping, and zero token logging. |

### 4. Top 5 Expected SDE/Backend Interview Questions

1. **What happens if a free-tier Render worker sleeps and the expired-hold cleanup job doesn't run?**
   `jobs/releaseExpiredHolds.js` is explicitly non-authoritative. The booking write filter itself (`$or: [{ status: 'AVAILABLE' }, { status: 'HELD', holdExpiresAt: { $lte: now } }]`) atomically reclaims expired holds inside the transaction, defensively cancels the unpaid prior appointment, and audits `HOLD_EXPIRED_RECLAIMED`.
2. **Why is `Appointment.slotId` indexed non-uniquely instead of `unique: true`?**
   A unique `slotId` index would block re-booking a slot after a cancellation or hold expiry because historical `CANCELLED` appointments stay in the collection for auditability. Instead, uniqueness is enforced on `{ doctorId: 1, activeReservationKey: 1 }` with `partialFilterExpression: { activeReservationKey: { $type: 'string' } }` and `$unset` `activeReservationKey` on terminal release.
3. **Why use `partialFilterExpression` instead of `sparse: true` on `Payment.providerPaymentId` / `providerEventId`?**
   Pre-webhook `Payment` records store explicit `null`. MongoDB `sparse: true` still indexes explicit `null` values, so a second pre-webhook order would fail with `E11000`. Filtering on `{ $type: 'string' }` excludes `null` cleanly while guaranteeing uniqueness once Razorpay assigns string IDs.
4. **Why use `updateOne(..., { $setOnInsert }, { upsert: true })` for notifications and slot renewal?**
   Inside a MongoDB multi-document transaction, any duplicate-key `11000` error aborts the entire transaction even if caught in JS. For notifications, upsert on `dedupeKey` keeps replays idempotent without aborting; for rolling slot renewal, `$setOnInsert` guarantees existing `AVAILABLE`, `HELD`, `BOOKED`, and `BLOCKED` slots are never modified or deleted.
5. **How do you defend against NoSQL operator injection in Express 5 where `req.query` is read-only?**
   `req.query` is never mutated and legacy sanitizer middleware is avoided. `validateRequest` parses `body`, `params`, and `query` through Zod v4 into allow-listed scalar objects stored on `req.validated`, regex search inputs are escaped with `escapeRegex`, and `.aggregate()` `$match` stages cast `ObjectId`s explicitly.
