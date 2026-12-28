# slotCare

Full-stack outpatient clinic scheduling platform with atomic UTC slot holds, automated FIFO waitlist offers, dual-path Razorpay verification, Cloudinary portraits, and role-isolated portals.

[![CI](https://github.com/s4chin-coder/slotcare/actions/workflows/ci.yml/badge.svg)](https://github.com/s4chin-coder/slotcare/actions/workflows/ci.yml)
![Node.js 22](https://img.shields.io/badge/Node.js-22.x-339933?logo=node.js&logoColor=white)
![MongoDB Atlas](https://img.shields.io/badge/MongoDB-Atlas%20Replica%20Set-47A248?logo=mongodb&logoColor=white)
![Express 5](https://img.shields.io/badge/Express-5.x-000000?logo=express&logoColor=white)
![React 19](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)
![Vite](https://img.shields.io/badge/Vite-7.x-646CFF?logo=vite&logoColor=white)
![Tailwind CSS](https://img.shields.io/badge/Tailwind%20CSS-v4%20%2F%20v3.4-06B6D4?logo=tailwindcss&logoColor=white)
![Razorpay](https://img.shields.io/badge/Razorpay-Test%20Mode-0C2451?logo=razorpay&logoColor=white)
![Cloudinary](https://img.shields.io/badge/Cloudinary-Media%20API-3448C5?logo=cloudinary&logoColor=white)
![Vitest](https://img.shields.io/badge/Vitest-10%20suites%20%2F%2057%20tests-6E9F18?logo=vitest&logoColor=white)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

---

## Live Demo Links

| Service | Live URL |
| --- | --- |
| **Patient Portal** | https://slotcare.vercel.app |
| **Staff Portal (Admin & Doctor)** | https://slotcare-egb8.vercel.app |
| **Backend API** | https://slotcare-backend.onrender.com |
| **Health Check** | https://slotcare-backend.onrender.com/api/v1/health |
| **GitHub Repository** | https://github.com/s4chin-coder/slotcare |

> **Cold-Start Note:** The backend runs on Render's Free tier and may take **~30–50 seconds** to wake up on the first request after inactivity.
>
> **Data Boundary:** Synthetic demonstration data only. **slotCare** is not a medical device, diagnostic service, or HIPAA/DPDP/GDPR-compliant records system.

---

## Public Demo Access

Recruiters and visitors can sign in with one click using env-gated demo login (`DEMO_LOGIN_ENABLED=true` on the live sandbox, disabled by default in source). Real 15-minute HS256 JWTs are issued server-side with zero passwords committed to Git or frontend bundles:

| Button | Portal | Synthetic Demo Email |
| --- | --- | --- |
| **Try Demo Patient** | Patient Portal (`slotcare.vercel.app/login`) | `patient.demo@slotcare.example` |
| **Try Demo Admin** | Staff Portal (`slotcare-egb8.vercel.app`) | `admin.demo@slotcare.example` |
| **Try Demo Doctor** | Staff Portal (`slotcare-egb8.vercel.app`) | `dr.meera.demo@slotcare.example` |

- **`DEMO_PROTECT_SHARED_DOCTORS=true`** blocks deleting shared `*.demo@slotcare.example` doctors in the public sandbox (`403 DEMO_ACTION_RESTRICTED`), while still letting visitors pause/resume, edit, or add and delete new non-demo doctors.

---

## Key Features

- **Real-time UTC slots & 10-minute atomic holds:** Server-computed `AvailabilitySlot` records from weekly hours, breaks, leaves, and IANA timezones; conditional `findOneAndUpdate` holds with partial unique `activeReservationKey` and `Idempotency-Key` replay safety.
- **Razorpay Test Mode + dual-path verification:** Instant server-verified Checkout endpoint (`POST /api/v1/payments/razorpay/verify`) plus authoritative raw-body signed webhook (`POST /api/v1/payments/razorpay/webhook` for `payment.captured` and `payment.failed`) sharing one atomic MongoDB transaction.
- **Role-isolated portals:** Dedicated `PATIENT`, `DOCTOR`, and `ADMIN` workspaces with `sessionStorage` JWT keys (`'token'`, `'aToken'`, `'dToken'`), `tokenVersion` revocation, and Zod v4 validation.
- **Automated FIFO waitlist & in-app notifications:** Join waitlists for fully booked dates, receive time-limited offers on cancel/reschedule/hold-expiry, claim atomically with live countdowns, and track updates via the notification bell (optional SMTP outbox cleanly disabled when blank).
- **Digital prescriptions & staff workflows:** Complete visits, mark no-shows after a 15-minute grace period, issue revisioned prescriptions (up to 25 medicines), toggle doctor availability, and edit weekly schedules.
- **Cloudinary portraits & monogram fallback:** Memory-only Multer (JPEG/PNG/WebP, ≤ 2 MB, magic-byte validation) + Cloudinary uploads (`slotcare/doctors`, `slotcare/patients`); `DoctorPortrait.jsx` renders crisp Clinical Blue monograms (`Dr. Meera Nair` → `MN`, `Dr. Arjun Rao` → `AR`) when a portrait is empty or fails to load.
- **Analytics & append-only audit logs:** MongoDB `.aggregate()` KPI dashboards for Admin and Doctor portals, legacy-safe clinic-wide appointments ledger, and redacted immutable `AuditEvent` logging.

---

## Architecture & Tech Stack

- **Patient Portal (`frontend/`):** React 19, Vite (`rolldown-vite@7.1.14`), Tailwind CSS v4, Axios, `lucide-react` — deployed on **Vercel**.
- **Staff Portal (`admin/`):** React 19, Vite 7, Tailwind CSS v3.4.19, Axios, `lucide-react` — deployed on **Vercel**.
- **Backend API (`backend/`):** Node.js 22, Express 5, Mongoose 9, Zod v4, Pino v10, Helmet v9, `express-rate-limit` — deployed on **Render**.
- **Database:** **MongoDB Atlas** replica set (`/slotcare`) with multi-document transactions and partial unique indexes.
- **Services:** **Razorpay** (Test Mode orders, fetch API & webhooks), **Cloudinary** (doctor/patient portraits), optional **SMTP** (Nodemailer, disabled by default).
- **Testing & CI:** **Vitest** + Supertest + `MongoMemoryReplSet` (**10 suites / 57 tests**) and Node 22 **GitHub Actions CI**.

```mermaid
flowchart LR
  subgraph Clients["Web Portals (Vercel)"]
    FE["Patient Portal<br/>(frontend/ · React 19 · Tailwind v4)"]
    AD["Staff Portal<br/>(admin/ · React 19 · Tailwind v3.4)"]
  end

  subgraph API["Backend API (Render · backend/ · Express 5)"]
    MW["Helmet · Strict CORS · Pino Redaction · Rate Limits<br/>express.raw() webhook before express.json()"]
    V1["/api/v1 Routes<br/>(Zod v4 · JWT RBAC · Idempotency-Key)"]
    JOBS["Background Jobs<br/>slotRenewalJob · waitlistJob"]
  end

  subgraph Data["MongoDB Atlas Replica Set (/slotcare)"]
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

### Dual-Path Razorpay Verification Flow

Browser Checkout callbacks are never trusted on their own. Both instant checkout verification and the raw-body webhook execute the exact same atomic MongoDB confirmation transaction (`confirmCapturedPaymentTx`), so whichever arrives first confirms once and the second returns `deduplicated: true`.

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

See [docs/architecture-and-threat-model.md](docs/architecture-and-threat-model.md) for the threat model and risk register.

---

## Environment Variables

Copy placeholders from [`.env.example`](.env.example). Never commit real `.env` files or place secrets in `VITE_*` variables.

| Workspace | Variable | Purpose / Default |
| --- | --- | --- |
| `backend/` | `NODE_ENV`, `PORT` | `development` / `production`, e.g. `4000` |
| `backend/` | `MONGODB_URI` | Replica-set URI with explicit DB name (e.g. `/slotcare`) |
| `backend/` | `JWT_SECRET` | Random secret (min 32 chars in `production`, 16 in dev/test) |
| `backend/` | `JWT_ISSUER`, `JWT_AUDIENCE` | Defaults: `slotcare-api`, `slotcare-clients` |
| `backend/` | `CORS_ALLOWED_ORIGINS` | Exact comma-separated origins (HTTPS-only in prod, no `*`) |
| `backend/` | `CLOUDINARY_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_SECRET_KEY` | Cloudinary credentials for doctor & patient photos |
| `backend/` | `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` | Razorpay Test Mode API & webhook HMAC secrets |
| `backend/` | `APP_TIMEZONE`, `HOLD_MINUTES`, `CANCELLATION_WINDOW_MINUTES`, `WAITLIST_OFFER_TTL_MINUTES` | Defaults: `Asia/Kolkata`, `10`, `120`, `30` |
| `backend/` | `LOG_LEVEL`, `TRUST_PROXY` | Defaults: `info`, `1` in prod / `false` in dev |
| `backend/` | `DEMO_LOGIN_ENABLED`, `DEMO_PROTECT_SHARED_DOCTORS` | Defaults: `false`, `false` (`true` on public sandbox) |
| `backend/` | `DEMO_ADMIN_EMAIL`, `DEMO_DOCTOR_EMAIL`, `DEMO_PATIENT_EMAIL` | Synthetic `.demo@slotcare.example` target accounts (`DEMO_DOCTOR_EMAIL` optional) |
| `backend/` | `SEED_ADMIN_PASSWORD`, `SEED_DEMO_PASSWORD` | Dev/staging seed script only (8–72 chars; refuses `production`) |
| `backend/` | `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `EMAIL_FROM`, `FRONTEND_BASE_URL` | Optional waitlist email outbox (disabled when blank; Render Free blocks ports `25`/`465`/`587`) |
| `backend/` | `WAITLIST_EMAIL_MAX_ATTEMPTS`, `WAITLIST_EMAIL_RETRY_BASE_SECONDS`, `WAITLIST_SWEEP_INTERVAL_SECONDS` | Defaults: `5`, `60`, `60` |
| `frontend/` | `VITE_API_BASE_URL` | Backend API origin (no trailing slash) |
| `frontend/` | `VITE_RAZORPAY_KEY_ID` | Publishable Razorpay test key fallback only |
| `admin/` | `VITE_API_BASE_URL` | Backend API origin (no trailing slash) |

---

## Local Setup & Seeding (17 Doctors)

```powershell
# 1. Install dependencies (Node 22.x; never use --force)
npm --prefix backend install
npm --prefix frontend install
npm --prefix admin install

# 2. Seed synthetic demo accounts & 17-doctor directory (refuses NODE_ENV=production)
#    Requires SEED_ADMIN_PASSWORD & SEED_DEMO_PASSWORD (8+ chars, <=72 UTF-8 bytes)
#    Seeds:
#      - admin.demo@slotcare.example (ADMIN) & patient.demo@slotcare.example (PATIENT)
#      - 2 preserved demo doctors: Dr. Meera Nair (dr.meera.demo@slotcare.example), Dr. Arjun Rao (dr.arjun.demo@slotcare.example)
#      - 15 directory doctors from frontend/src/assets/assets.js (Dr. Richard James .. Dr. Amelia Hill)
#        with deterministic Cloudinary portraits: slotcare/doctors/seed-doc1 .. seed-doc15
#    Idempotent: skips existing accounts and materializes 60-day rolling UTC slots via $setOnInsert.
npm --prefix backend run seed

# 3. Start all 3 dev servers
npm --prefix backend run dev
npm --prefix frontend run dev
npm --prefix admin run dev
```

---

## Razorpay Webhook Endpoint & Local Simulation

- **Live webhook URL:** `POST https://slotcare-backend.onrender.com/api/v1/payments/razorpay/webhook`
- **Events to enable in Razorpay Dashboard (Test Mode):**
  - `payment.captured` *(required — confirms `HELD → CONFIRMED` / `PENDING → PAID` / `BOOKED`, or queues `REFUND_PENDING` if hold expired)*
  - `payment.failed` *(recommended — records `FAILED` attempt + audit event)*
- **Raw body invariant:** Mounted with `express.raw({ type: 'application/json', limit: '256kb' })` strictly **before** `express.json()` for exact HMAC-SHA256 verification.

Simulate a signed webhook locally (refuses `NODE_ENV=production`):

```powershell
node backend/scripts/simulateRazorpayWebhook.js --url http://localhost:4000/api/v1/payments/razorpay/webhook --order-id <order_id> --amount <minor_units> --currency INR --event payment.captured
```

---

## Testing & CI

Run the full backend `MongoMemoryReplSet` integration suite (skips Cloudinary upload cleanly when `NODE_ENV === 'test'`):

```powershell
Push-Location backend; npm test; Pop-Location
```

Run frontend & admin checks:

```powershell
npm --prefix frontend run lint
npm --prefix frontend run build
npm --prefix admin run lint
npm --prefix admin run build
```

GitHub Actions (`.github/workflows/ci.yml`) runs on every push to `main` and pull request using Node.js 22:
- **Backend:** `npm ci`, `node --check` on key entrypoints/scripts, and all **10 integration suites (57 tests)**.
- **Frontend & Admin:** `npm ci`, `npm run lint`, `npm run build`, and `dist/favicon.svg` verification.

---

## API Overview & Deployment Notes

<details>
<summary><b>Full <code>/api/v1</code> Route Reference</b></summary>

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
| **Admin** | `GET` | `/api/v1/clinic/admin/appointments` | `ADMIN` | Paginated/filterable clinic ledger (legacy-safe ObjectId filter) |
| **Admin** | `GET` | `/api/v1/clinic/admin/audit-events` | `ADMIN` | Paginated append-only redacted audit logs |
| **Admin** | `GET` | `/api/v1/clinic/admin/doctors` | `ADMIN` | Paginated doctor directory (`includeDeleted`, `q`, `speciality`) |
| **Admin** | `POST` | `/api/v1/clinic/admin/doctors` | `ADMIN` | Multipart create doctor + login + 60-day UTC slots |
| **Admin** | `PATCH` | `/api/v1/clinic/admin/doctors/:doctorId` | `ADMIN` | Edit allow-listed doctor fields + optional replacement image |
| **Admin** | `PATCH` | `/api/v1/clinic/admin/doctors/:doctorId/availability` | `ADMIN` | Toggle `acceptingBookings` on/off |
| **Admin** | `DELETE` | `/api/v1/clinic/admin/doctors/:doctorId` | `ADMIN` | Transactional soft-delete (guarded when `DEMO_PROTECT_SHARED_DOCTORS=true`) |

</details>

<details>
<summary><b>Deployment Blueprint Notes</b></summary>

- **Backend (Render):** [`render.yaml`](render.yaml) configures `rootDir: backend`, `NODE_VERSION: 22.12.0`, `npm ci` / `npm start`, and `healthCheckPath: /api/v1/health`. It intentionally omits `plan: free` so you can select the Free Web Service tier manually in Render's dashboard.
- **Frontends (Vercel):** [`frontend/vercel.json`](frontend/vercel.json) and [`admin/vercel.json`](admin/vercel.json) rewrite `/(.*) -> /index.html` for SPA client routing.
- **Database (Atlas):** Uses a dedicated `/slotcare` replica-set database seeded via `backend/scripts/seed.js` (2 user accounts + 17 synthetic doctors).
- **Planning & History:** [PLAN.md](PLAN.md) · [PROGRESS.md](PROGRESS.md)

</details>

---

## Screenshots

Screenshots will be added to [`docs/screenshots/`](docs/screenshots/README.md) (5 planned desktop captures: Patient Home, Live Slot Picker, My Appointments, Admin Dashboard, and Doctor Workspace).

---

## License & Author

Released under the [MIT License](LICENSE) © 2026 Sachin Tomar ([`s4chin-coder`](https://github.com/s4chin-coder)).
