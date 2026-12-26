# slotCare

Full-stack outpatient clinic scheduling platform with atomic UTC slot holds, automated FIFO waitlist offers, dual-path Razorpay payment verification, and role-isolated portals.

[![CI](https://github.com/s4chin-coder/slotcare/actions/workflows/ci.yml/badge.svg)](https://github.com/s4chin-coder/slotcare/actions/workflows/ci.yml)
![Node.js 22](https://img.shields.io/badge/Node.js-22.x-339933?logo=node.js&logoColor=white)
![MongoDB](https://img.shields.io/badge/MongoDB-Replica%20Set-47A248?logo=mongodb&logoColor=white)
![Express 5](https://img.shields.io/badge/Express-5.x-000000?logo=express&logoColor=white)
![React 19](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)
![Vite](https://img.shields.io/badge/Vite-7.x-646CFF?logo=vite&logoColor=white)
![Tailwind CSS](https://img.shields.io/badge/Tailwind%20CSS-v4%20%2F%20v3.4-06B6D4?logo=tailwindcss&logoColor=white)
![Vitest](https://img.shields.io/badge/Vitest-10%20suites%20%2F%2057%20tests-6E9F18?logo=vitest&logoColor=white)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

> **Live Demo & Status:** Cloud deployment (Render + Vercel + MongoDB Atlas) is **pending**. Run locally with the commands below. Public sandboxes support opt-in, env-gated one-click demo login (`DEMO_LOGIN_ENABLED=true`, disabled by default) alongside `DEMO_PROTECT_SHARED_DOCTORS=true` to prevent deleting shared `*.demo@slotcare.example` doctors while still allowing full CRUD on newly added doctors.
>
> **Data Boundary:** Synthetic demonstration data only. **slotCare** is not a medical device, diagnostic service, or HIPAA/DPDP/GDPR-compliant records system.

---

## At a Glance

| Capability | Implementation Highlights |
| --- | --- |
| **Role-Based Access** | Strictly isolated `PATIENT`, `DOCTOR`, and `ADMIN` portals using 15-min HS256 JWTs in `sessionStorage`, `tokenVersion` revocation, and Zod v4 validation |
| **Booking & Atomic Holds** | Server-computed UTC `AvailabilitySlot` records, conditional `findOneAndUpdate` holds, partial unique `activeReservationKey`, `Idempotency-Key` replays, and 120-min cancel/reschedule window |
| **Dual-Path Payments** | Instant server-verified Checkout endpoint (`POST /api/v1/payments/razorpay/verify`) + raw-body HMAC-SHA256 webhook (`POST /api/v1/payments/razorpay/webhook`) sharing one atomic MongoDB transaction |
| **Waitlist & Notifications** | Automated FIFO waitlist offers on cancel/reschedule/hold-expiry, live offer countdowns, idempotent claims, in-app notification bell, and optional SMTP outbox (`emailEnabled: false` when blank) |
| **Media & Monograms** | Memory-only Multer (JPEG/PNG/WebP, ≤ 2 MB, magic-byte check) + Cloudinary uploads with UUID public IDs and rollback cleanup; `DoctorPortrait.jsx` monogram fallback (`Dr. Meera Nair` → `MN`, `Dr. Arjun Rao` → `AR`) |
| **Quality Gates** | **10 integration suites / 57 tests** (`MongoMemoryReplSet`), `0` ESLint errors/warnings, `0` `npm audit` advisories across all 3 workspaces, and Node 22 GitHub Actions CI |

---

## Architecture

```mermaid
flowchart LR
  subgraph Clients["Web Portals"]
    FE["Patient Portal<br/>(frontend/ · React 19 · Tailwind v4)"]
    AD["Staff Portal<br/>(admin/ · React 19 · Tailwind v3.4)"]
  end

  subgraph API["Backend API (backend/ · Express 5)"]
    MW["Helmet · Strict CORS · Pino Redaction · Rate Limits<br/>express.raw() webhook before express.json()"]
    V1["/api/v1 Routes<br/>(Zod v4 · JWT RBAC · Idempotency-Key)"]
    JOBS["Background Jobs<br/>slotRenewalJob · waitlistJob"]
  end

  subgraph Data["MongoDB Atlas Replica Set"]
    DB["Transactions & Partial Unique Indexes<br/>AvailabilitySlot · Appointment · Payment<br/>WaitlistEntry · Prescription · Notification · AuditEvent"]
  end

  subgraph External["External Services"]
    RZP["Razorpay Test Mode<br/>Orders · Fetch API · Webhooks"]
    CLD["Cloudinary<br/>Doctor & Patient Images"]
    SMTP["Optional SMTP<br/>(Disabled when blank)"]
  end

  FE -->|"HTTPS JSON + Bearer JWT"| MW
  AD -->|"HTTPS JSON + Bearer JWT"| MW
  MW --> V1
  V1 --> DB
  JOBS --> DB
  V1 --> RZP
  RZP -->|"Signed raw webhook"| MW
  V1 --> CLD
  JOBS -.->|"Optional outbox"| SMTP
```

---

## Dual-Path Razorpay Payment Verification

Browser Checkout callbacks are never trusted on their own. Both instant checkout verification and the asynchronous webhook share the exact same atomic MongoDB transaction (`confirmCapturedPaymentTx`), so whichever arrives first confirms once and the second returns `deduplicated: true`.

```mermaid
sequenceDiagram
  actor Patient
  participant FE as Patient Portal (MyAppointments)
  participant API as Express /api/v1
  participant RZP as Razorpay API / Webhooks
  participant DB as MongoDB Transaction

  Patient->>FE: Complete Test Mode checkout
  RZP-->>FE: order_id, payment_id, signature
  FE->>API: POST /api/v1/payments/razorpay/verify
  API->>API: Constant-time HMAC-SHA256 check
  API->>RZP: GET /v1/payments/:payment_id (Basic Auth)
  RZP-->>API: order_id, amount, currency, status
  alt status == captured & hold active
    API->>DB: confirmCapturedPaymentTx (CAPTURED / CONFIRMED / PAID / BOOKED)
    API-->>FE: 200 confirmed (or 200 deduplicated: true)
  else hold expired before capture
    API->>DB: Mark payment REFUND_PENDING + notify patient
    API-->>FE: 200 late_payment_refund_pending
  else status == authorized
    API-->>FE: 202 pending_capture (stays HELD / PENDING)
  end

  Note over RZP,API: Closed-tab / network-drop reconciliation
  RZP->>API: POST /api/v1/payments/razorpay/webhook (express.raw)
  API->>API: Verify x-razorpay-signature (HMAC-SHA256)
  API->>DB: Same confirmCapturedPaymentTx (deduplicated: true if already confirmed)
  API-->>RZP: 200 OK
```

---

## Key Engineering & Security Decisions

- **Token storage & revocation:** Short-lived 15-minute HS256 JWTs stored in `sessionStorage` (`'token'`, `'aToken'`, `'dToken'`) with mutual staff-token clearing on login and `tokenVersion` revocation on doctor soft-delete.
- **Idempotency & race safety:** `POST /api/v1/appointments`, reschedule, cancel, and waitlist claims accept `Idempotency-Key` headers backed by SHA-256 payload hashing and a TTL `IdempotencyKey` collection. Replayed bookings return both `id` and `appointmentId`.
- **Safe redirects & UX:** `frontend/src/utils/safeRedirect.js` prevents open redirects on `?next=` and notification deep links (`/waitlist?offer=<id>`). `DoctorPortrait.jsx` strips `"Dr."` prefixes for crisp initials (`MN`, `AR`) whenever a portrait URL is empty or fails loading.
- **Append-only redacted audits:** Every sensitive mutation emits immutable `AuditEvent` documents stripped of passwords, hashes, tokens, signatures, emails, and clinical notes. Razorpay errors pass through `extractSafePaymentProviderError` before logging.
- **Legacy-safe admin ledger:** `listAdminAppointments` scopes queries to valid `ObjectId` references and non-null `startAt`/`status` fields, preventing `CastError` `500` responses if malformed legacy records exist in a migrated database.
- **Env-gated public demo mode:** Instead of committing passwords into Git or client bundles, `GET /api/v1/auth/demo-config` returns only `{ enabled, roles }` and rate-limited `POST /api/v1/auth/demo-login` issues real role-scoped JWTs with redacted `DEMO_LOGIN_ISSUED` audit events when `DEMO_LOGIN_ENABLED=true`.

See [docs/architecture-and-threat-model.md](docs/architecture-and-threat-model.md) for the threat model and risk register.

---

## Details & Reference

<details>
<summary><b>API Endpoint Overview (<code>/api/v1</code>)</b></summary>

| Group | Method | Path | Auth / Role | Purpose |
| --- | --- | --- | --- | --- |
| **Health** | `GET` | `/api/v1/health` | Public | Liveness probe |
| **Health** | `GET` | `/api/v1/readiness` | Public | Readiness probe (`200` connected, `503` otherwise) |
| **Auth** | `POST` | `/api/v1/auth/register` | Public (rate limited) | Register `PATIENT` (client `role` stripped) |
| **Auth** | `POST` | `/api/v1/auth/login` | Public (rate limited) | Patient login (15m Bearer JWT) |
| **Auth** | `POST` | `/api/v1/auth/doctor/login` | Public (rate limited) | Doctor login (15m Bearer JWT) |
| **Auth** | `POST` | `/api/v1/auth/admin/login` | Public (rate limited) | Admin login (15m Bearer JWT) |
| **Auth** | `GET` | `/api/v1/auth/demo-config` | Public | Returns `{ enabled, roles }` only (no emails/secrets) |
| **Auth** | `POST` | `/api/v1/auth/demo-login` | Public (rate limited) | Env-gated one-click JWT login + `DEMO_LOGIN_ISSUED` audit |
| **Auth** | `GET` | `/api/v1/auth/me` | Any active role | Fetch safe active account projection |
| **Auth** | `PATCH` | `/api/v1/auth/me` | `PATIENT` | Update structured profile fields |
| **Auth** | `PATCH` | `/api/v1/auth/me/avatar` | `PATIENT` | Upload/replace avatar (`multipart/form-data`, `image`, ≤ 2 MB) |
| **Doctors** | `GET` | `/api/v1/doctors` | Public | List/search/filter/sort active non-deleted doctors |
| **Doctors** | `GET` | `/api/v1/doctors/:doctorId` | Public | Public doctor profile |
| **Doctors** | `GET` | `/api/v1/doctors/:doctorId/slots` | Public | Server-computed available UTC slots (max 30-day browse window) |
| **Doctors** | `PUT` | `/api/v1/doctors/me/schedule` | `DOCTOR` | Update weekly hours/breaks/leave/timezone & materialize slots |
| **Appointments** | `GET` | `/api/v1/appointments/mine` | `PATIENT` | Paginated patient appointments |
| **Appointments** | `GET` | `/api/v1/appointments/doctor` | `DOCTOR` | Paginated assigned doctor appointments |
| **Appointments** | `POST` | `/api/v1/appointments` | `PATIENT` + `Idempotency-Key` | Atomic slot hold (server-computed fee; lazy expired-hold reclaim) |
| **Appointments** | `GET` | `/api/v1/appointments/:appointmentId` | Owner / Assigned / `ADMIN` | Appointment detail |
| **Appointments** | `POST` | `/api/v1/appointments/:appointmentId/cancel` | `PATIENT`/`DOCTOR`/`ADMIN` | Cancel visit (120-min patient window; optional `Idempotency-Key`) |
| **Appointments** | `POST` | `/api/v1/appointments/:appointmentId/reschedule` | `PATIENT` + `Idempotency-Key` | Atomic swap to target slot |
| **Waitlist** | `POST` | `/api/v1/waitlist` | `PATIENT` | Join FIFO waitlist for a fully booked date |
| **Waitlist** | `GET` | `/api/v1/waitlist/me` | `PATIENT` | Paginated waitlist entries (optional `status` filter) |
| **Waitlist** | `DELETE` | `/api/v1/waitlist/:entryId` | `PATIENT` | Leave waitlist (cascades offer immediately if `OFFERED`) |
| **Waitlist** | `POST` | `/api/v1/waitlist/:entryId/claim` | `PATIENT` + `Idempotency-Key` | Claim active offer atomically into `HELD` appointment + order |
| **Notifications** | `GET` | `/api/v1/notifications` | Any active role | List user notifications + `unreadCount` |
| **Notifications** | `PATCH` | `/api/v1/notifications/:notificationId/read` | Owner | Mark notification read |
| **Payments** | `POST` | `/api/v1/payments/orders` | `PATIENT` | Create or reuse Razorpay order for held appointment |
| **Payments** | `POST` | `/api/v1/payments/razorpay/verify` | `PATIENT` (rate limited) | Constant-time HMAC-SHA256 + Razorpay API fetch verification |
| **Payments** | `POST` | `/api/v1/payments/razorpay/webhook` | Raw-body HMAC-SHA256 | Authoritative webhook confirmation / late-capture `REFUND_PENDING` |
| **Clinic / Staff** | `POST` | `/api/v1/clinic/appointments/:appointmentId/complete` | `DOCTOR` | Complete visit (optional prescription) |
| **Clinic / Staff** | `POST` | `/api/v1/clinic/appointments/:appointmentId/no-show` | `DOCTOR` | Mark no-show after 15-min grace period |
| **Clinic / Staff** | `POST` | `/api/v1/clinic/appointments/:appointmentId/prescription` | `DOCTOR` | Issue/revise prescription (max 25 medicines) |
| **Clinic / Staff** | `GET` | `/api/v1/clinic/appointments/:appointmentId/prescription` | Owner / Assigned / `ADMIN` | Read prescription summary |
| **Clinic / Staff** | `GET` | `/api/v1/clinic/doctor/analytics` | `DOCTOR` | Doctor `.aggregate()` analytics (`from`/`to` UTC, max 366 days) |
| **Admin** | `GET` | `/api/v1/clinic/admin/analytics` | `ADMIN` | Admin `.aggregate()` analytics (`from`/`to` UTC, max 366 days) |
| **Admin** | `GET` | `/api/v1/clinic/admin/appointments` | `ADMIN` | Paginated/filterable clinic ledger (incl. `REFUND_PENDING` & removed doctors) |
| **Admin** | `GET` | `/api/v1/clinic/admin/audit-events` | `ADMIN` | Paginated append-only redacted audit logs |
| **Admin** | `GET` | `/api/v1/clinic/admin/doctors` | `ADMIN` | Paginated doctor directory (`includeDeleted`, `q`, `speciality`) |
| **Admin** | `POST` | `/api/v1/clinic/admin/doctors` | `ADMIN` | Multipart create doctor + login + 60-day UTC slots |
| **Admin** | `PATCH` | `/api/v1/clinic/admin/doctors/:doctorId` | `ADMIN` | Edit allow-listed doctor fields + optional replacement image |
| **Admin** | `PATCH` | `/api/v1/clinic/admin/doctors/:doctorId/availability` | `ADMIN` | Toggle `acceptingBookings` on/off |
| **Admin** | `DELETE` | `/api/v1/clinic/admin/doctors/:doctorId` | `ADMIN` | Transactional soft-delete (guarded when `DEMO_PROTECT_SHARED_DOCTORS=true`) |

</details>

<details>
<summary><b>Environment Variables Reference (Names Only)</b></summary>

Copy placeholders from [`.env.example`](.env.example). Never commit real `.env` files or put secrets in `VITE_*` variables.

- **Backend Core:** `NODE_ENV`, `PORT`, `MONGODB_URI` (include explicit DB name, e.g. `/slotcare`), `APP_TIMEZONE` (`Asia/Kolkata`), `HOLD_MINUTES` (`10`), `CANCELLATION_WINDOW_MINUTES` (`120`), `WAITLIST_OFFER_TTL_MINUTES` (`30`), `LOG_LEVEL` (`info`), `TRUST_PROXY` (`1` in prod, `false` otherwise).
- **Security & Demo Mode:** `JWT_SECRET` (min 32 chars in prod, 16 in dev/test), `JWT_ISSUER` (`slotcare-api`), `JWT_AUDIENCE` (`slotcare-clients`), `CORS_ALLOWED_ORIGINS` (exact comma-separated origins; HTTPS-only in prod; no wildcards), `DEMO_LOGIN_ENABLED` (`false`), `DEMO_ADMIN_EMAIL`, `DEMO_DOCTOR_EMAIL` (optional; blank picks first active accepting `*.demo@slotcare.example` doctor), `DEMO_PATIENT_EMAIL`, `DEMO_PROTECT_SHARED_DOCTORS` (`false`). Dev-only seed script: `SEED_ADMIN_PASSWORD`, `SEED_DEMO_PASSWORD`.
- **Razorpay (Test Mode):** `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`.
- **Cloudinary:** `CLOUDINARY_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_SECRET_KEY`.
- **Optional SMTP (Waitlist Offer Emails):** `SMTP_HOST`, `SMTP_PORT` (`587`), `SMTP_SECURE` (`false`), `SMTP_USER`, `SMTP_PASS`, `EMAIL_FROM`, `FRONTEND_BASE_URL`, `WAITLIST_EMAIL_MAX_ATTEMPTS` (`5`), `WAITLIST_EMAIL_RETRY_BASE_SECONDS` (`60`), `WAITLIST_SWEEP_INTERVAL_SECONDS` (`60`). Leaves `emailEnabled: false` cleanly when `SMTP_HOST`/`EMAIL_FROM` are blank (in-app notifications still work; Render Free blocks outbound SMTP ports `25`/`465`/`587`).
- **Frontend (`frontend/.env`):** `VITE_API_BASE_URL`, `VITE_RAZORPAY_KEY_ID` (publishable test key only).
- **Admin (`admin/.env`):** `VITE_API_BASE_URL`.

</details>

<details>
<summary><b>Local Development & Webhook Simulation</b></summary>

```powershell
# 1. Install dependencies (Node 22.x; never use --force)
npm --prefix backend install
npm --prefix frontend install
npm --prefix admin install

# 2. Seed synthetic demo accounts (refuses NODE_ENV=production; requires 8+ char env passwords)
#    Seeds: admin.demo@slotcare.example, patient.demo@slotcare.example,
#           dr.meera.demo@slotcare.example, dr.arjun.demo@slotcare.example
npm --prefix backend run seed

# 3. Start all 3 dev servers
npm --prefix backend run dev
npm --prefix frontend run dev
npm --prefix admin run dev

# 4. Run checks & solo integration tests
Push-Location backend; npx vitest run tests/integration --hookTimeout=120000 --testTimeout=30000; Pop-Location
npm --prefix frontend run lint
npm --prefix frontend run build
npm --prefix admin run lint
npm --prefix admin run build
```

Simulate a signed Razorpay webhook locally (refuses `NODE_ENV=production`):

```powershell
node backend/scripts/simulateRazorpayWebhook.js --url http://localhost:4000/api/v1/payments/razorpay/webhook --order-id <order_id> --amount <minor_units> --currency INR --event payment.captured
```

Dev-only legacy doctor backfill (dry-run by default):

```powershell
node backend/scripts/migrateLegacyDoctors.js --dry-run
node backend/scripts/migrateLegacyDoctors.js --apply
```

</details>

<details>
<summary><b>Deployment Checklist (Render + Vercel + Atlas)</b></summary>

1. **MongoDB Atlas:** Provision a replica-set cluster with a clean `/slotcare` database name in `MONGODB_URI`.
2. **Backend (Render):** Use [`render.yaml`](render.yaml) (`rootDir: backend`, Node `22.12.0`, `npm ci` / `npm start`, health check `/api/v1/health`). Set all `sync: false` secrets plus `DEMO_LOGIN_ENABLED=true`, `DEMO_ADMIN_EMAIL=admin.demo@slotcare.example`, `DEMO_DOCTOR_EMAIL=dr.meera.demo@slotcare.example`, `DEMO_PATIENT_EMAIL=patient.demo@slotcare.example`, and `DEMO_PROTECT_SHARED_DOCTORS=true`. Seed the 4 `.demo@slotcare.example` accounts into the Atlas DB.
3. **Frontends (2 Vercel projects):** [`frontend/vercel.json`](frontend/vercel.json) and [`admin/vercel.json`](admin/vercel.json) include `/(.*) -> /index.html` SPA rewrites. Set `VITE_API_BASE_URL` (plus publishable `VITE_RAZORPAY_KEY_ID` on `frontend/`).
4. **CORS & Webhooks:** Set `CORS_ALLOWED_ORIGINS` to your exact HTTPS Vercel origins (no trailing slashes, no wildcards). Point Razorpay Test Mode webhooks to `https://<your-render-domain>/api/v1/payments/razorpay/webhook` with events **`payment.captured`** (required) and **`payment.failed`** (recommended).
5. **SMTP note:** Leave SMTP env vars blank on Render Free (outbound ports `25`/`465`/`587` are blocked); in-app notifications work out of the box.

</details>

<details>
<summary><b>Project Structure & Verification Summary</b></summary>

```text
slotcare/
├── .github/workflows/ci.yml        # Node 22 CI: backend tests + frontend/admin lint & build
├── .env.example                    # Safe placeholder env contract (zero secrets)
├── render.yaml                     # Render blueprint for backend/
├── docs/
│   ├── architecture-and-threat-model.md
│   └── screenshots/README.md       # Capture checklist for real UI screenshots
├── backend/
│   ├── app.js, server.js           # Express 5 composition & graceful job shutdown
│   ├── config/                     # applicationConfig (Zod v4), mongodb, cloudinary, razorpay
│   ├── constants/                  # Canonical appointment/slot state transitions
│   ├── controllers/, routes/v1/    # Thin HTTP adapters & versioned routers
│   ├── jobs/                       # slotRenewalJob, waitlistJob, releaseExpiredHolds
│   ├── middlewares/                # auth/RBAC/validateRequest, memory-only multer
│   ├── models/                     # User, Doctor, AvailabilitySlot, Appointment, Payment, etc.
│   ├── scripts/                    # seed.js, simulateRazorpayWebhook.js, migrateLegacyDoctors.js
│   ├── services/                   # Core transactional domain logic
│   ├── utils/                      # AppError
│   ├── validators/                 # Zod v4 schemas
│   └── tests/integration/          # 10 MongoMemoryReplSet suites (57 tests)
├── frontend/                       # Patient Portal (React 19, Vite, Tailwind v4)
│   ├── public/favicon.svg          # Clinical Blue #1D4ED8 stethoscope icon
│   └── vercel.json
└── admin/                          # Staff Portal (React 19, Vite, Tailwind v3.4.19)
    ├── public/favicon.svg          # Dark Navy #0F172A stethoscope icon
    └── vercel.json
```

**Latest Verified Results (commit base `9696d06`):**
- **Backend integration tests (`10 passed (10)`, `57 passed (57)` in `28.24s`):**
  - `adminAppointments.test.js` (`4`), `adminDoctors.test.js` (`4`), `coreBookingPayment.test.js` (`11`), `demoLogin.test.js` (`4`), `doctorAvailabilityToggle.test.js` (`2`), `patientAvatarUpload.test.js` (`4`), `paymentVerify.test.js` (`8`), `slotRenewalJob.test.js` (`6`), `waitlist.test.js` (`6`), `waitlistEmailAndJob.test.js` (`8`).
- **Lint & builds:** `frontend` ESLint `0/0`, build `2.21s` (`index-BL-7yY26.js 513.17 kB`, `index-Cl9TeYj8.css 59.57 kB`; non-fatal >500 kB chunk warning); `admin` ESLint `0/0`, build `17.70s` (`index-B6WV8xCa.js 476.18 kB`, `index-C6MWpw_q.css 26.50 kB`).
- **`npm audit` (read-only):** `0` runtime (`--omit=dev`) and `0` full advisories across `backend/`, `frontend/`, and `admin/`.
- **Planning & History:** [PLAN.md](PLAN.md) · [PROGRESS.md](PROGRESS.md)

</details>

---

## Screenshots

Screenshots will be added to [`docs/screenshots/`](docs/screenshots/README.md) (5 planned desktop captures: Patient Home, Live Slot Picker, My Appointments, Admin Dashboard, and Doctor Workspace).

---

## License & Author

Released under the [MIT License](LICENSE) © 2026 Sachin Tomar ([`s4chin-coder`](https://github.com/s4chin-coder)).
