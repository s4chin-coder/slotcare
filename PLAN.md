# Prescripto Placement-Ready Upgrade Plan

## 0. **Executive Recommendation**

Prescripto should remain a lean JavaScript MERN application with three deployable workspaces: the Express/Mongoose API in backend, the patient React/Vite app in frontend, and the combined Admin/Doctor React/Vite app in admin. It does not need microservices, Kafka, a framework rewrite, or a second database.

Refactor the tutorial-style route/controller code into a versioned API with thin routes and controllers, domain services, Mongoose models, request validation, centralized errors, and a small outbox-style notification layer. Replace the mutable doctor.slots_booked object as the booking authority with materialized availability slots and an atomic reservation operation. Replace appointment flags (cancelled, payment, isCompleted) with one explicit appointment status and payment records. Keep only safe, minimal appointment snapshots for historical display.

Add these new layers:

- API foundation: environment validation, logging, request IDs, security headers, CORS allow-list, rate limits, error middleware, health/readiness endpoints.
- Identity and policy: role-bearing short-lived JWTs, generic authentication, role checks, account ownership checks, and rate-limited authentication routes.
- Domain services: appointment, availability, payment, notification, audit, prescription, analytics, and upload services.
- Reliability: transactions where more than one collection changes, unique database indexes, idempotency keys, duplicate-key conflict handling, and a persisted notification outbox.
- Product depth: schedules/leave, real availability search, appointment timeline/rescheduling/cancellation rules, prescriptions, dashboards, and an in-app notification center.

The core portfolio demo becomes:

Register -> search doctors and server-computed slots -> reserve atomically -> pay and confirm through a verified webhook -> doctor consults and issues a prescription -> patient is notified -> all lifecycle changes appear in the audit trail -> patient reviews the summary.

### P0 session decision and Core MVP Stop Line

P0 uses a 15-minute JWT access token in browser sessionStorage, sent only as Authorization: Bearer. It survives an F5 refresh in the same demo tab, clears when that tab/window is closed, and avoids the current localStorage persistence. This is a deliberate demo trade-off, not an XSS cure: a same-origin XSS can still read sessionStorage. Mitigate it with short expiry, no token logging, strict output handling, a CSP added in deployment, and no third-party scripts. P1 may introduce HttpOnly refresh-token rotation only with an explicit cross-origin cookie, CSRF, origin, logout, and revocation design.

The **Core MVP Stop Line** is immediately after the verified foundation, RBAC, atomic availability, booking/cancel/reschedule, signed Razorpay webhook, persisted in-app notification, and core-flow/concurrency tests. Prescription/PDF and rich analytics remain valuable P0 polish after that line, but placement deadlines must not cause the reliability core to be cut.

This plan intentionally treats all current records as synthetic demonstration data. It makes no claim that the resulting project is a clinical diagnostic system or compliant with HIPAA, DPDP, GDPR, or any other medical/privacy regime.

## 1. **Current Codebase Audit**

### Repository and backend

| Severity | Exact evidence | Issue and impact | Fix direction |
|---|---|---|---|
| Critical | backend/controllers/userController.js: bookAppointment | Reads doctor.slots_booked, mutates it in memory, saves an appointment, then overwrites the doctor document. Two simultaneous requests can both see a free slot and create two appointments. A failure between writes leaves records inconsistent. | Replace it with an atomic conditional slot reservation plus a MongoDB transaction and a unique doctor/start index. |
| Critical | backend/models/appointmentModel.js | Three independent flags (cancelled, payment, isCompleted) permit contradictory states such as paid + cancelled + completed. There are no timestamps, refs, state history, or payment transaction data. | Introduce a status enum, status-history/audit events, ObjectId refs, timestamps, versioning, and a separate payment model. |
| Critical | backend/controllers/userController.js: paymentRazorpay and verfiyRazorpay | Any logged-in user may create an order for an arbitrary appointment ID; ownership is not checked. Browser callback is the only completion path; there is no Razorpay webhook, idempotency record, amount/currency/status verification, or refund handling. | Make payment creation owner-checked, record provider orders, verify signed webhooks over raw body, use idempotent payment events, and confirm the appointment only after server verification. |
| Critical | backend/controllers/userController.js, doctorController.js, adminController.js | Patient, doctor, and admin cancellation paths update appointment and doctor availability differently, without transactions, transition checks, refunds, notifications, or audit history. Doctor cancellation never releases the doctor slot. | Route all state changes through one appointment lifecycle service and policy engine. |
| Critical | backend/middlewares/authAdmin.js and backend/controllers/adminController.js: loginAdmin | Admin authentication is a plaintext email/password pair from environment variables. Its JWT payload is the concatenated secret, has no expiry or role claim, and cannot be revoked/audited. | Seed a hashed admin account for demo data; issue role, issuer, audience, expiry, subject, and token-version claims; enforce generic RBAC middleware. |
| High | backend/middlewares/authUser.js and authDoctor.js | Tokens have no expiry, issuer, audience, algorithm policy, or role claim. Each role uses a different custom header (token, dtoken, atoken), and error messages are returned with HTTP 200. | Standardize Authorization: Bearer tokens, explicit role claims, 401/403 responses, error codes, short expiry, and authorization helpers. |
| High | backend/server.js | CORS is open to every origin, there is no Helmet, rate limiting, body-size limit, request ID, structured logging, health/readiness endpoint, or centralized error boundary. Startup does not wait for MongoDB to connect. | Build an app factory, validate config before startup, await database connection, add security middleware and graceful shutdown. |
| High | backend/middlewares/multer.js | Disk uploads retain original filenames, have no file size/type/count limit, no magic-byte validation, and no cleanup strategy. User/admin controllers upload arbitrary files to Cloudinary. | Use controlled memory/temporary storage, tight limits, allow-listed image types, content validation/transformation, stream upload, and cleanup. |
| High | backend/controllers/adminController.js: addDoctor | Request fields, fee, address JSON, upload metadata, and duplicate-email errors are not robustly validated. The UI logs the entire FormData, including the doctor password. | Validate at API boundary with Zod, return safe conflicts, and remove browser/server console logging of credentials or PII. |
| High | backend/controllers/userController.js: updateProfile | JSON.parse(address) accepts malformed/unbounded values until runtime; profile image has no policy. Updates can partially succeed before upload failure. | Validate structured multipart fields, use a profile service, and make the chosen update flow recoverable. |
| High | backend/controllers/userController.js: bookAppointment | docId, date, and time are accepted from the client without ObjectId/date/time-zone validation. A missing doctor is dereferenced, and a patient can select past, arbitrary, or schedule-incompatible slots. | Use UTC start/end dates, validate against generated availability and doctor schedule/leave rules, and return 404/409/422 appropriately. |
| High | backend/controllers/doctorController.js: updateDoctorProfile | A doctor can write unvalidated fee, availability, and address fields; schedule management is absent. | Validate limited editable fields and move working hours, breaks, leave, and capacity to schedule APIs. |
| Medium | backend/models/userModel.js | address is an unconstrained Object, gender/dob/phone are weakly typed, email lacks normalization, and a very large base64 image is the default field. There are no timestamps or soft-delete fields. | Add structured subdocuments, trim/lowercase email, normalizers, field bounds, timestamps, and a small generated/default avatar URL. |
| Medium | backend/models/doctorModel.js | address and slots_booked are unconstrained Objects; experience is presentation text; fees lack bounds; there are no timestamps/indexes beyond email. | Remove slots_booked as booking source, store numeric experience/fee minor units, structured address, schedule config, availability state, and indexes. |
| Medium | backend/controllers/doctorController.js: doctorList | The public list returns every doctor without pagination/filtering and includes fields such as address and slots_booked that are unnecessary for discovery. | Use a public projection, pagination, speciality/name/availability filters, and a separate slots endpoint. |
| Medium | backend/controllers/* | Database errors are logged with console.log and their raw message is returned. All outcomes use JSON success flags rather than consistent HTTP statuses. | Introduce AppError, a single error handler, safe public messages, Pino redaction, and a documented error envelope. |
| Medium | backend/controllers/doctorController.js: doctorDashboard | Earnings count any completed or paid appointment, including cancelled paid appointments, and dashboard endpoints load all appointments into memory then reverse them. | Use aggregation pipelines filtered by canonical paid/refunded state; sort/limit in MongoDB. |
| Medium | backend/config/mongodb.js | It concatenates a database name onto MONGODB_URI, has no connection failure handling, and server startup does not await it. | Require an explicit full MongoDB URI/database name and expose readiness state. |
| Medium | backend/config/cloudinary.js | It silently configures Cloudinary without required-variable checks or upload policy. | Validate required credentials and centralize safe upload options. |
| Low | backend/server.js and controller/route names | port is lower-case, API spelling includes Appontment, verfiyRazorpay, availablity, and authenthication. | Standardize names while replacing legacy routes in one coordinated frontend release. |
| Low | backend/package.json | There are no real test, lint, format, seed, migration, or CI scripts. nodemon is in dependencies instead of development dependencies. | Add quality scripts and move development-only packages appropriately. |

### Patient frontend

| Severity | Exact evidence | Issue and impact | Fix direction |
|---|---|---|---|
| High | frontend/src/App.jsx | Imports ./pages/contact and ./components/navbar while actual files are Contact.jsx and Navbar.jsx. This works on case-insensitive Windows but can fail on Linux CI/Vercel. | Correct casing and introduce a filename convention. |
| High | frontend/src/pages/Appointment.jsx | The client generates fixed 10:00-21:00 slots for seven browser-local days and trusts doctor.slots_booked. It does not understand breaks, leave, server timezone, holds, or real availability. docSlots[slotIndex][0] can be absent and throw. | Fetch server-generated slots; use ISO times and disabled/empty states; submit an idempotent booking request. |
| High | frontend/src/pages/MyAppointments.jsx | Payment failure is swallowed by an empty catch, Razorpay callback is browser-driven, and the view knows only boolean states with no policy, timeline, reschedule, receipt, or notification state. | Drive the UI from canonical API status, protected payment states, and lifecycle actions. |
| Medium | frontend/src/context/AppContext.jsx and page components | Tokens persist in localStorage, Axios headers are manually repeated, console logging remains, and network/load/error handling is inconsistent. | Add a shared API client, request/error mapping, memory-held short-lived token strategy, query/state hooks, and guarded routes. |
| Medium | frontend/src/pages/MyProfile.jsx | Editing mutates global user context while typing; image input has no client-side policy; no loading, cancel/revert, or accessible error state exists. | Use local form state and server validation; show upload constraints and save/revert states. |
| Medium | frontend/src/pages/Doctors.jsx | Filtering is hard-coded client side with no query, pagination, server-side availability, sort, or empty-state behavior. | Implement accessible search/filter controls backed by paginated doctor discovery API. |
| Medium | frontend/src/components/* | Images generally use empty alt text, click-only divs are not keyboard controls, and there are limited loading, error, empty, focus, or mobile states. | Use semantic links/buttons, meaningful alt text, labels, focus visibility, reduced motion, skeleton/empty/error views, and responsive tests. |
| Low | frontend/src/assets/assets.js and components | A legacy static doctors array and several tutorial assets/copy remain even though doctors are loaded from the API. | Retain only seed/assets actually used and replace placeholder content with project documentation/demo copy. |
| Low | frontend/src/App.jsx, RelatedDoctors.jsx, TopDoctors.jsx, Appointment.jsx | Lint finds unused toast, use, doctors, and data imports; several hook dependency warnings remain. | Resolve lint violations while extracting data hooks. |

### Admin/Doctor frontend and repository hygiene

| Severity | Exact evidence | Issue and impact | Fix direction |
|---|---|---|---|
| High | admin/src/App.jsx and components/Sidebar.jsx | Routing is gated only by presence of either token. A doctor can navigate to admin paths in the SPA; backend denial is not represented with a forbidden screen. | Add role-aware route guards, separate layouts, and explicit 401/403/logout behavior. |
| High | admin/src/context/AdminContext.jsx and DoctorContext.jsx | Appointment/doctor data and token-related values are written to console. Tokens use custom headers and localStorage. | Remove logs, use the shared authenticated client, and apply the auth/session policy consistently. |
| Medium | admin/src/pages/Doctor/DoctorAppointments.jsx | appointments.reverse() mutates context state during render, which can flip order across renders. Similar reverse logic appears in backend dashboard controllers. | Request server-sorted pages; render immutable arrays. |
| Medium | admin/src/pages/Admin/DotorsList.jsx | Availability is a single unconfirmed boolean toggle with no schedule, leave, reason, audit, or race protection. | Replace with schedule/unavailability management and an audited status change flow. |
| Medium | admin/src/pages/Admin/AllApointments.jsx and DoctorDashboard.jsx | Dashboards present tutorial counts and card lists rather than date-range analytics, lifecycle timeline, revenue/refund state, no-show/cancellation rates, or audit views. | Add dashboard query endpoints and filterable analytical views. |
| Medium | admin/src/pages/Login.jsx | Component name is lower-case despite Hooks use, errors are silently swallowed, and assets import is unused. | Rename it Login, surface normalized errors, and satisfy lint. |
| Low | admin/src/pages/Admin/AllApointments.jsx and DotorsList.jsx | Misspelled filenames and imports are platform/maintenance hazards. | Rename to AllAppointments.jsx and DoctorsList.jsx, then update all imports. |
| Low | admin/src/context/AppContext.jsx | Misspelled cuurency and weak date parsing/age calculation are presentation-only assumptions. | Replace with locale-safe formatting helpers supplied by a shared UI utility. |
| High | repository root | backend/.env, frontend/.env, and admin/.env physically exist. .gitignore excludes them, but this directory is not currently recognized by git, so tracked status cannot be verified. | Never copy these values into documentation; rotate secrets if the folder has ever been shared; add redacted .env.example files and confirm ignores after Git is initialized/restored. |
| Medium | repository root | backend/node_modules, frontend/node_modules, and admin/node_modules are present on disk. They should remain ignored and not be committed. Root has no package.json, README.md.txt is empty, and the app READMEs are Vite templates. | Keep independent workspace package files, add a real root README, and document reproducible per-workspace commands. |
| High | frontend and admin quality gates | Current lint results are 7 errors/7 warnings in frontend and 13 errors/6 warnings in admin; backend test currently exits with “no test specified.” | Make lint and tests green before feature work is accepted. |

## 2. **Requirement Analysis & Scope**

### Business goal and roles

The project should demonstrate reliable outpatient appointment operations for a fictional clinic network:

- Patient: creates an account, searches doctors, views real slots, books/cancels/reschedules, pays in a sandbox, receives in-app notifications, views history, and downloads a post-consultation summary.
- Doctor: maintains working hours/breaks/leave, reviews only assigned appointments, records consultation notes/prescription, marks completed/no-show, and sees personal metrics.
- Admin: manages doctors, oversees appointments and exceptional cancellations, views aggregate metrics, and reviews audit events. Admin is not a clinical supervisor.

### P0: must-have

- Safe environment/configuration, validation, error handling, logs, CORS, Helmet, rate limits, health checks, and RBAC.
- Atomic slot reservation backed by database constraints, explicit appointment/payment states, idempotency, cancellation/reschedule rules, and server-side fee calculation.
- Doctor schedule, leave, generated availability, searchable/paginated discovery, and stable UTC/time-zone handling.
- In-app notifications with persisted status/deduplication, appointment timeline, audit history, prescription/consultation notes, and downloadable summary.
- Razorpay sandbox payment order + signed webhook verification + idempotent payment records, because Razorpay is already present in the current implementation.
- Patient/admin/doctor UX with protected routes, accessible loading/error/empty states, corrected file names, dashboards, and analytics.
- Unit/integration/concurrency/RBAC tests, lint/format scripts, synthetic seed data, documentation, and a deployable environment contract.

### P1: only after P0 passes

- SMTP email delivery as a fallback to in-app notifications.
- Bounded AI symptom-to-specialty helper and structured visit-summary drafting.
- Refresh-token rotation, password reset email, and optional account lockout improvements.
- Playwright end-to-end suite, CSV analytics export, OpenAPI UI, and Stripe only if a real product need replaces Razorpay.

### P2: explicitly out of scope

- Diagnosis, triage decisions, emergency care, prescribing recommendations, telemedicine/video calls, insurance adjudication, e-pharmacy, laboratory integrations, multi-tenant billing, microservices, Kafka, native mobile apps, and real patient migration.

### Truthful boundaries

- This is a scheduling and documentation demo, not a medical device or clinical decision system.
- Use synthetic doctors, profiles, appointments, payments, and prescriptions only. Never use real patient data in screenshots, seeds, demos, logs, or test fixtures.
- Security controls improve engineering quality but do not justify HIPAA/compliance claims. Legal/compliance review, data-processing agreements, retention policy, monitoring, incident response, accessibility audit, and penetration testing are outside this portfolio scope.
- Payment implementation is sandbox-first. A real launch would require product, finance, security, and provider review.

## 3. **Recommended Stack & Simplifications**

| Area | Choice | Why |
|---|---|---|
| Runtime | Keep Node.js, Express 5, JavaScript ESM, Mongoose, MongoDB | Matches current code and avoids a rewrite while allowing strong service boundaries. |
| API contract | Versioned REST under /api/v1 with JSON error envelope and multipart only for images | Clear for React clients, interviews, tests, and incremental migration. |
| Validation | Add Zod schemas at every route boundary; retain Mongoose as persistence validation | Zod produces usable API errors before controller logic; Mongoose remains a defense in depth. |
| Auth | Short-lived signed JWT access tokens using Authorization: Bearer; role/issuer/audience/expiry/token-version claims | Use a short-lived 15-minute Bearer JWT in sessionStorage for P0 (survives F5; documented XSS trade-off); reserve refresh cookies for P1. |
| Security | Add helmet, express-rate-limit, strict CORS allow-list, request size limits, Pino/pino-http redaction | High signal, small dependency footprint, and directly addresses current gaps. |
| Booking | AvailabilitySlot collection plus Appointment collection; conditional findOneAndUpdate and transactions | Makes a slot a first-class locked resource and prevents double booking without distributed infrastructure. |
| Payments | Keep Razorpay; add Payment collection and signed webhook endpoint | The repository already depends on Razorpay. Do not add Stripe unless Razorpay is deliberately replaced. |
| Notifications | MongoDB Notification outbox plus in-app center; SMTP/Nodemailer only in P1 | In-app delivery is reliable and demoable without depending on email infrastructure. |
| File storage | Keep Cloudinary; hardened Multer plus Cloudinary transformations | Existing provider, but validate images before and during upload. |
| PDF | Add PDFKit for server-generated consultation summaries | Produces a deterministic, authorization-protected download and keeps sensitive formatting off the client. |
| Testing | Vitest + Supertest + mongodb-memory-server replica set; Playwright in P1 | Fast unit/API tests and realistic transaction/concurrency tests without a shared dev database. |
| Quality | ESLint, Prettier, lint-staged optional, npm scripts, GitHub Actions optional | Green, repeatable quality gates matter more than adding another framework. |

Do not add Redux, GraphQL, Docker/Kubernetes, queues, Redis, Kafka, or microservices in P0. MongoDB indexes and conditional writes solve the actual contention level of this application.

### Verified versions and Express 5 guardrails

The repository manifests currently declare Express ^5.2.1 and Mongoose ^9.0.2 in backend/package.json, React ^19.1.1 and react-router-dom ^7.9.3 in frontend/package.json, and React ^19.2.0 and react-router-dom ^7.12.0 in admin/package.json. No workspace has an engines.node declaration. The React/Router mismatch is not automatically a defect because the apps deploy independently, but it should be aligned deliberately rather than drift accidentally.

Pin Node 22.x through each workspace engines.node, Render, Vercel project configuration, and CI setup. Use Zod for parsing/validation and construct a new typed/allow-listed filter object for every Mongoose query. Do not mutate req.query, pass raw client objects to Mongoose, or add legacy query-sanitization middleware solely by habit: this API targets Express 5, and validation is the compatible defense against NoSQL operator injection.

## 4. **End-to-End Architecture**

~~~mermaid
flowchart LR
  P[Patient React app] -->|HTTPS Authorization Bearer| API
  D[Admin/Doctor React app] -->|HTTPS Authorization Bearer| API
  API[Express /api/v1]
  API --> SEC[Security middleware: CORS, Helmet, rate limits, request ID]
  SEC --> R[Routes]
  R --> V[Zod validation + authenticate + requireRole]
  V --> C[Thin controllers]
  C --> S[Domain services]
  S --> M[Mongoose models/repositories]
  M --> DB[(MongoDB Atlas)]
  S --> CLD[Cloudinary image service]
  S --> RP[Razorpay order API]
  RP --> WH[Signed Razorpay webhook]
  WH --> S
  S --> O[Notification outbox + audit events]
  O --> N[In-app notification API]
  O -. P1 .-> SMTP[Email provider]
~~~

Component boundaries:

- Routes only declare method, path, middleware, and controller.
- Controllers parse validated input and translate service output into HTTP responses. They contain no MongoDB business rules.
- Services own authorization-to-resource checks, lifecycle transitions, transactions, idempotency, external calls, notifications, and audits.
- Models/repositories own schema/indexes and query projections. No controller mutates a doctor document as a side effect of booking.
- The payment webhook is isolated from normal JSON parsing so its raw request body can be signature verified.

Every new backend controller, service, and middleware starts with exactly three short responsibility lines: what it owns, the inputs/outputs it accepts/returns, and the invariant it protects. For example: “Responsibility: atomically create/release appointment reservations.” “Input/output: validated patient + slot request -> appointment result.” “Invariant: only one active reservation owns a doctor/start time.” This makes Route -> Controller -> Service -> Model/Repository -> MongoDB traceable in a live interview without hiding behavior in generic helper names.

Security boundaries:

- Browser values are untrusted: dates, fees, doctor IDs, status values, images, payment callback payloads, and AI text are all validated server-side.
- The server calculates money and policy decisions. Clients receive only eligible actions.
- Only the payment provider’s verified server-to-server event can move a paid appointment to confirmed.
- Patient, doctor, and admin queries are always scoped by the authenticated subject/role before data is read or written.
- Public doctor projections exclude credentials, schedules, availability internals, patient data, and operational notes.

## 5. **Core Workflows & Edge-Case Routing**

~~~mermaid
stateDiagram-v2
  [*] --> AvailableSlot
  AvailableSlot --> Held: atomic reserve succeeds
  Held --> AvailableSlot: payment hold expires or booking fails
  Held --> Booked: free/cash confirmation or verified payment
  Booked --> Completed: doctor completes consultation
  Booked --> NoShow: doctor marks no-show after start
  Booked --> Cancelled: permitted patient/doctor/admin cancellation
  Held --> Cancelled: patient abandons/cancels hold
  Cancelled --> AvailableSlot: slot released when policy permits
  Completed --> [*]
  NoShow --> [*]
  Cancelled --> [*]
~~~

The diagram separates a reusable slot from its historical appointment. AvailabilitySlot.status is AVAILABLE, HELD, BOOKED, or BLOCKED. Appointment.status is HELD, CONFIRMED, COMPLETED, CANCELLED, or NO_SHOW. A cancellation creates a terminal appointment history/audit event and releases the associated future slot back to AVAILABLE when the cancellation rule allows it; it never deletes the appointment.

Exact transition rules:

| From | Actor | To | Preconditions and effects |
|---|---|---|---|
| AVAILABLE | Patient | HELD | Slot exists, belongs to the selected active doctor, is within booking horizon, and atomic conditional update wins. Create appointment with server-calculated fee and a 10-minute hold. |
| HELD | Payment webhook/system | CONFIRMED | Matching provider order is captured, signature/event is valid, amount/currency/appointment ownership match, and event is not already processed. Mark slot BOOKED. |
| HELD | Patient/system | CANCELLED or release | Patient cancels before payment or expiry worker finds holdExpiredAt. Clear reservation and make future slot AVAILABLE. |
| CONFIRMED | Patient | CANCELLED | Appointment belongs to patient, not started/completed, and start time is at least the configurable cancellation window away. Start refund workflow only when paid and eligible. |
| CONFIRMED | Doctor/Admin | CANCELLED | Doctor owns the appointment or actor is admin. Require a reason; admin override and late-cancel reason are audited. |
| CONFIRMED | Patient | HELD then CONFIRMED | Reschedule first atomically holds the target slot, checks the same policy, then releases old slot and confirms/retains valid payment under one transaction. If target hold fails, the original remains unchanged. |
| CONFIRMED | Doctor | COMPLETED | Doctor owns it, scheduled start has passed or an explicitly audited override is allowed. Create notes/prescription after/with completion. |
| CONFIRMED | Doctor | NO_SHOW | Doctor owns it and time is past a configurable grace period. Reason is required. |
| terminal | any | another terminal | Reject with 409 INVALID_STATE_TRANSITION; do not silently toggle flags. |

Edge cases:

- Concurrent booking returns one 201/202 reservation and all losing requests receive 409 SLOT_UNAVAILABLE without exposing another patient.
- Reused Idempotency-Key with the same patient/request returns the original response; reuse with different payload returns 409 IDEMPOTENCY_KEY_REUSED.
- Expired or canceled payment orders cannot confirm a released/re-booked slot.
- A doctor becoming unavailable blocks new holds but does not silently cancel confirmed appointments; the doctor/admin workflow resolves them with notifications.
- Breaks, leave, past times, DST transitions, and a date outside the configured booking horizon are rejected by server-generated availability.

## 6. **Proposed Repository Structure**

### Antigravity execution target tree (authoritative)

This compact tree is the authoritative file manifest for the token-scoped Antigravity phases in Section 14. Every file below is assigned to an explicit phase scope; a deliberately reopened composition file such as app.js is listed again only where wiring changes. PROGRESS.md appears in every phase only for hand-off notes. [new] does not exist today; [refactor] changes an existing file.

    prescripto/
    ├── README.md                                      [new]
    ├── .env.example                                  [new; names/placeholders only]
    ├── .antigravityignore                            [refactor/present]
    ├── PROGRESS.md                                   [refactor/present]
    ├── render.yaml                                   [new]
    ├── docs/architecture-and-threat-model.md         [new]
    ├── backend/
    │   ├── package.json                              [refactor]
    │   ├── server.js                                 [refactor]
    │   ├── app.js                                    [new]
    │   ├── config/{applicationConfig,razorpay}.js    [new]
    │   ├── config/{mongodb,cloudinary}.js            [refactor]
    │   ├── constants/appointmentStates.js            [new]
    │   ├── controllers/{auth,doctor,appointment,paymentAndNotification,clinic}Controller.js [new/refactor]
    │   ├── middlewares/auth.js                       [new]
    │   ├── middlewares/multer.js                     [refactor]
    │   ├── validators/{auth,common,doctor,appointment}.js [new]
    │   ├── models/{user,doctor,availabilitySlot,appointment,payment,notification,auditEvent,idempotencyKey,prescription}Model.js [new/refactor]
    │   ├── routes/v1/{auth,doctor,appointment,paymentAndNotification,clinic}Routes.js [new]
    │   ├── services/{auth,availability,appointment,audit,paymentAndNotification,consultationAnalytics}Service.js [new]
    │   ├── utils/appError.js                         [new]
    │   ├── jobs/releaseExpiredHolds.js               [new]
    │   ├── scripts/{seed,simulateRazorpayWebhook}.js [new]
    │   └── tests/integration/coreBookingPayment.test.js [new]
    ├── frontend/
    │   ├── package.json                              [refactor]
    │   ├── vercel.json                               [new]
    │   └── src/{context/AppContext,pages/Appointment,pages/MyAppointments}.jsx [refactor]
    └── admin/
        ├── package.json                              [refactor]
        ├── vercel.json                               [new]
        └── src/{context/AdminContext,context/DoctorContext,App}.jsx [refactor]

## 7. **Data Contracts & MongoDB Schemas**

### Core documents

| Collection | Key fields | Required indexes/constraints |
|---|---|---|
| users | name, normalized email, passwordHash, role: PATIENT or ADMIN, phone, profileImage, address subdocument, dateOfBirth, active, tokenVersion, timestamps, deletedAt | unique normalized email; active/createdAt index. ADMIN is stored here, not in a separate admin collection. Never return passwordHash/tokenVersion. |
| doctors | name, normalized email, passwordHash, role: DOCTOR, speciality, qualifications, experienceYears, consultationFeeMinor, currency, profile image, address, active, acceptingBookings, timezone, scheduleVersion, timestamps | unique normalized email; speciality + active; normalized name/text-like discovery index; acceptingBookings. |
| availabilitySlots | doctorId, startAt, endAt, timezone, status, appointmentId, patientId while held, holdExpiresAt, scheduleVersion, createdAt/updatedAt | unique compound doctorId + startAt; status + startAt; appointmentId sparse. This is the lockable scheduling authority. |
| appointments | patientId, doctorId, slotId, startAt, endAt, timezone, status, feeMinor, currency, paymentStatus, statusVersion, activeReservationKey, cancellation/refund metadata, minimal snapshots, timestamps, deletedAt | patientId + startAt; doctorId + startAt; status + startAt; unique doctorId + activeReservationKey partial where activeReservationKey exists. The slot index is primary protection; partial unique index is defense in depth. |
| payments | appointmentId, patientId, provider, providerOrderId, providerPaymentId, providerEventId, amountMinor, currency, status, signatureVerifiedAt, raw-event hash, refund metadata, timestamps | unique providerOrderId; partial unique providerPaymentId/providerEventId only when each is a string; appointmentId + status. |
| notifications | recipientType, recipientId, type, appointmentId, title, body, payload, dedupeKey, deliveryStatus, readAt, timestamps | unique dedupeKey; recipientId + readAt + createdAt. P0 delivery means persisted/in-app; email fields are P1. |
| auditEvents | actorType, actorId, entityType, entityId, action, before/after safe metadata, requestId, occurredAt | entityType + entityId + occurredAt; actorId + occurredAt. Make records append-only in application code. |
| prescriptions | appointmentId, patientId, doctorId, diagnosisFreeText, notes, medicines array, issuedAt, revision, pdfStorageKey, timestamps | unique appointmentId + revision; patientId + issuedAt; doctorId + issuedAt. |
| idempotencyKeys | actorId, route, key, requestHash, responseStatus, responseBodyHash/reference, expiresAt | unique actorId + route + key; TTL expiresAt index. Never persist sensitive full responses unnecessarily. |

Use ObjectId refs for identity relationships. Store startAt/endAt as UTC Date values, keep the doctor IANA timezone such as Asia/Kolkata as display context, and format in the browser only for presentation. Store money as integer minor units with a currency code; never calculate monetary totals from float values supplied by a client.

### Schedule and availability contract

Doctor.schedule is a validated weekly template (weekday, start, end, slotDurationMinutes, breaks) plus leave/unavailable ranges. Publishing a schedule increments scheduleVersion and materializes AvailabilitySlot records for a rolling 60-day horizon. A schedule service removes only unused future AVAILABLE slots; it never overwrites a HELD/BOOKED slot. Leave creation rejects a conflicting confirmed appointment unless an authorized, audited resolution workflow has handled it.

Appointment minimal snapshots retain patient display name and doctor display name/speciality/fee at booking for history. Do not embed full User/Doctor documents or password-adjacent/operational fields as the current appointment model does.

### Legacy data migration

Before implementation, export a backup of the current synthetic collections. Migration reads current appointment userId/docId/slotDate/slotTime, parses only valid dates, maps them to UTC, builds normalized snapshots, then creates a BOOKED availability slot and an appointment status from the legacy flags. Conflicting legacy records are written to a migration report for manual synthetic-data cleanup rather than silently choosing one. For a portfolio project, a documented seed/reset is preferable if records are demonstrably demo data.

### Compact implementation contracts

These are intentionally small, copy-ready contracts. Antigravity phases may add imports, top-of-file responsibility comments, and non-sensitive projections, but must preserve the enum/index/error semantics.

~~~js
// validators/common.js — standard public error payload
export const apiErrorSchema = z.object({
  code: z.string().min(1),
  message: z.string().min(1),
  requestId: z.string().min(1),
  fieldErrors: z.record(z.string(), z.array(z.string())).optional(),
});

export const toApiError = ({ code, message, requestId, fieldErrors }) =>
  apiErrorSchema.parse({ code, message, requestId, ...(fieldErrors ? { fieldErrors } : {}) });
// HTTP response shape: { code, message, requestId, fieldErrors? }
~~~

~~~js
// models/availabilitySlotModel.js
const slotStatuses = ['AVAILABLE', 'HELD', 'BOOKED', 'BLOCKED'];
const availabilitySlotSchema = new Schema({
  doctorId: { type: Schema.Types.ObjectId, ref: 'doctor', required: true, index: true },
  startAt: { type: Date, required: true },
  endAt: { type: Date, required: true },
  timezone: { type: String, required: true },
  status: { type: String, enum: slotStatuses, default: 'AVAILABLE', required: true },
  appointmentId: { type: Schema.Types.ObjectId, ref: 'appointment', default: null },
  heldByPatientId: { type: Schema.Types.ObjectId, ref: 'user', default: null },
  holdExpiresAt: { type: Date, default: null },
  scheduleVersion: { type: Number, required: true },
}, { timestamps: true });
availabilitySlotSchema.index({ doctorId: 1, startAt: 1 }, { unique: true });
availabilitySlotSchema.index({ status: 1, startAt: 1 });
~~~

~~~js
// models/appointmentModel.js
const appointmentStatuses = ['HELD', 'CONFIRMED', 'COMPLETED', 'CANCELLED', 'NO_SHOW'];
const appointmentSchema = new Schema({
  patientId: { type: Schema.Types.ObjectId, ref: 'user', required: true, index: true },
  doctorId: { type: Schema.Types.ObjectId, ref: 'doctor', required: true, index: true },
  slotId: { type: Schema.Types.ObjectId, ref: 'availabilitySlot', required: true, index: true },
  startAt: { type: Date, required: true },
  endAt: { type: Date, required: true },
  timezone: { type: String, required: true },
  status: { type: String, enum: appointmentStatuses, required: true, default: 'HELD' },
  feeMinor: { type: Number, required: true, min: 0 },
  currency: { type: String, required: true, enum: ['INR'] },
  paymentStatus: { type: String, enum: ['NOT_REQUIRED', 'PENDING', 'PAID', 'REFUND_PENDING', 'REFUNDED'], required: true },
  activeReservationKey: { type: String, default: undefined },
  statusVersion: { type: Number, required: true, default: 1 },
}, { timestamps: true });
appointmentSchema.index(
  { doctorId: 1, activeReservationKey: 1 },
  { unique: true, partialFilterExpression: { activeReservationKey: { $type: 'string' } } },
);
appointmentSchema.index({ patientId: 1, startAt: 1 });
~~~

Set activeReservationKey only while status is HELD or CONFIRMED, and $unset it when an appointment is CANCELLED or an expired hold is released. The partial unique { doctorId: 1, activeReservationKey: 1 } index—not slotId uniqueness—is the slot-history-safe guard: historical cancelled/expired appointments may retain the same slotId while only one active reservation can own that doctor/time.

~~~js
// models/paymentModel.js
const paymentSchema = new Schema({
  appointmentId: { type: Schema.Types.ObjectId, ref: 'appointment', required: true, index: true },
  patientId: { type: Schema.Types.ObjectId, ref: 'user', required: true },
  provider: { type: String, enum: ['RAZORPAY'], required: true },
  providerOrderId: { type: String, required: true },
  providerPaymentId: { type: String, default: null },
  providerEventId: { type: String, default: null },
  amountMinor: { type: Number, required: true, min: 0 },
  currency: { type: String, required: true },
  status: { type: String, enum: ['CREATED', 'CAPTURED', 'FAILED', 'REFUND_PENDING', 'REFUNDED'], required: true },
}, { timestamps: true });
paymentSchema.index({ providerOrderId: 1 }, { unique: true });
paymentSchema.index(
  { providerPaymentId: 1 },
  { unique: true, partialFilterExpression: { providerPaymentId: { $type: 'string' } } },
);
paymentSchema.index(
  { providerEventId: 1 },
  { unique: true, partialFilterExpression: { providerEventId: { $type: 'string' } } },
);
~~~

The partial unique indexes exclude explicit null values, so multiple pre-webhook Payment records cannot trigger E11000 before Razorpay assigns an ID.

~~~js
// models/notificationModel.js and models/auditEventModel.js
const notificationSchema = new Schema({
  recipientId: { type: Schema.Types.ObjectId, required: true, index: true },
  recipientRole: { type: String, enum: ['PATIENT', 'DOCTOR', 'ADMIN'], required: true },
  type: { type: String, required: true },
  appointmentId: { type: Schema.Types.ObjectId, ref: 'appointment', default: null },
  title: { type: String, required: true },
  body: { type: String, required: true },
  dedupeKey: { type: String, required: true },
  deliveryStatus: { type: String, enum: ['PERSISTED', 'READ'], default: 'PERSISTED' },
  readAt: { type: Date, default: null },
}, { timestamps: true });
notificationSchema.index({ dedupeKey: 1 }, { unique: true });

const auditEventSchema = new Schema({
  actorId: { type: Schema.Types.ObjectId, default: null },
  actorRole: { type: String, required: true },
  entityType: { type: String, required: true },
  entityId: { type: Schema.Types.ObjectId, required: true },
  action: { type: String, required: true },
  safeBefore: { type: Schema.Types.Mixed, default: null },
  safeAfter: { type: Schema.Types.Mixed, default: null },
  requestId: { type: String, required: true },
}, { timestamps: { createdAt: true, updatedAt: false } });
auditEventSchema.index({ entityType: 1, entityId: 1, createdAt: 1 });
// Application code only inserts audit events; it exposes no update/delete service.
~~~

~~~js
// models/idempotencyKeyModel.js
const idempotencyKeySchema = new Schema({
  actorId: { type: Schema.Types.ObjectId, required: true },
  route: { type: String, required: true },
  key: { type: String, required: true },
  requestHash: { type: String, required: true },
  responseStatus: { type: Number, default: null },
  responseReference: { type: String, default: null },
  expiresAt: { type: Date, required: true },
}, { timestamps: true });
idempotencyKeySchema.index({ actorId: 1, route: 1, key: 1 }, { unique: true });
idempotencyKeySchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
~~~

Safe filters are always constructed from parsed scalar values, never spread from request body/query objects. Example: const slotFilter = { doctorId: parsedDoctorId, startAt: parsedStartAt, scheduleVersion: parsedVersion }; never AvailabilitySlot.find(req.query) or { ...req.body }.

## 8. **Business Validation & Policy Rules**

### Request validation

| Input | Rule |
|---|---|
| Registration/login | Trim name; normalize email; enforce bounded password policy; never disclose account existence on login; rate-limit by IP and normalized identifier. |
| IDs | Strict MongoDB ObjectId shape and authorization-to-resource check after validation. |
| Dates/times | Accept ISO-8601 UTC start time only; reject past, malformed, off-grid, unavailable, leave/break, and out-of-horizon values. |
| Fees/currency | Admin-created fee is a bounded non-negative integer in supported minor units. Appointment fee is read from server-side doctor data at reservation time. |
| Profile fields | Bounded Unicode strings, normalized phone format, address object shape, allowed gender/preference enum where kept, and a valid historical birth date. |
| Pagination/filtering | Page >= 1, limit 1-50, allow-listed speciality/sort values, bounded search string. |
| Notes/prescriptions | Only assigned doctor after/at consultation; bounded text lengths and structured medicines with name, dosage, frequency, duration, instructions. |

### Slot and state policy

| Rule | P0 decision |
|---|---|
| Horizon | Materialize next 60 days; client may browse a configured maximum of 30 days. |
| Hold | Payment-required booking holds for 10 minutes. A job and read-time check release expiry idempotently. |
| Availability | Doctor must be active and accepting bookings; weekly hours/breaks/leave determine slot generation. |
| Capacity | One patient per doctor slot in P0. Future group appointments require a separate capacity model. |
| Reschedule | One active appointment at a time; hold new slot first; preserve old booking on conflict; policy window matches cancellation. |
| Completion/no-show | Doctor only, after scheduled time/grace period; terminal changes require a reason where clinically/operationally relevant. |

### Cancellation/refund policy for the demo

| Situation | Decision |
|---|---|
| Patient cancels at least 120 minutes before start | Allow. Release slot. If payment is captured, create a refund-pending payment record and notification. |
| Patient cancels inside 120 minutes or after start | Reject with policy message; admin may override with an audited reason. |
| Doctor/admin cancels | Allow with reason; release future slot and notify patient. If paid, create refund-pending record. |
| Held unpaid appointment | Cancel/release immediately; no refund. |
| Duplicate cancel or terminal appointment | Return idempotent prior result for same key or 409 state conflict; never release another appointment’s slot. |

Make the window an environment/config value and label it as a demo business policy, not a healthcare/legal rule.

### Upload and notification policy

| Area | Rule |
|---|---|
| Image uploads | One image, <= 2 MB, JPEG/PNG/WebP only, verify MIME plus file signature, strip/transform metadata, generate bounded dimensions, random server-side name, no original filename in public URL. |
| Cloudinary | Signed server-side upload only; use folder/preset policy; delete new asset if the database update fails where possible. |
| In-app notification | Every important appointment/payment/prescription event is persisted exactly once by dedupe key. Recipient can list paginated notifications and mark only their own as read. |
| Email fallback P1 | Send only from a durable queued notification; retry bounded attempts with exponential backoff; record attempts and do not block appointment transitions. |
| Logging | Do not log Authorization headers, passwords, payment signatures, profile addresses, note text, raw webhook body, or uploaded file content. |

## 9. **Error Handling, Concurrency & Idempotency**

### Error taxonomy

| HTTP | Code | Public message pattern |
|---|---|---|
| 400 | BAD_REQUEST | Request could not be processed. |
| 401 | AUTH_REQUIRED or INVALID_TOKEN | Please sign in again. |
| 403 | FORBIDDEN | You do not have permission to do that. |
| 404 | RESOURCE_NOT_FOUND | The requested resource was not found. |
| 409 | SLOT_UNAVAILABLE, INVALID_STATE_TRANSITION, IDEMPOTENCY_KEY_REUSED | The requested change conflicts with current state. |
| 422 | VALIDATION_FAILED, CANCELLATION_WINDOW_PASSED | Review the highlighted fields or policy message. |
| 429 | RATE_LIMITED | Try again later. |
| 502/503 | PAYMENT_PROVIDER_UNAVAILABLE or SERVICE_UNAVAILABLE | The service is temporarily unavailable; no duplicate action was created. |
| 500 | INTERNAL_ERROR | Something went wrong. The request ID can be supplied to support. |

Every error response includes code, message, requestId, and field errors only for safe validation failures. Pino logs the cause/server stack with redaction; the client never sees raw MongoDB, JWT, Cloudinary, Razorpay, or JSON parse errors.

### Atomic booking design

1. Controller authenticates patient and validates body plus Idempotency-Key.
2. Idempotency service loads/creates a patient-scoped key in a transaction. A replay returns the stored outcome before booking work.
3. Appointment service uses one findOneAndUpdate whose allow-listed filter is doctorId, startAt, scheduleVersion, and $or: [{ status: 'AVAILABLE' }, { status: 'HELD', holdExpiresAt: { $lte: now } }]. The update turns the winning slot into HELD with the requesting patient, fresh holdExpiresAt, and no client-controlled update operators. This is authoritative lazy expiry: a sleeping free-tier Render worker cannot strand a slot because the booking write reclaims an expired hold atomically.
4. In the same MongoDB transaction, create the HELD appointment, attach it to the slot, compute fee/currency from the Doctor document, insert audit/notification outbox records, and save the idempotent outcome.
5. If payment is required, create a provider order for the stored fee and persist its Payment record. If that provider call fails, compensate by releasing the still-owned HELD slot or return a recoverable payment-pending state. Do not create two provider orders for a retried key.
6. Razorpay webhook verifies its raw body signature using timing-safe comparison, locks/deduplicates providerEventId, checks provider order/amount/currency/appointment/status, then transitions HELD to CONFIRMED/BOOKED transactionally.

MongoDB transaction tests must run against a replica set. Atlas is normally deployed as a replica set; local integration testing must use MongoMemoryReplSet rather than a standalone in-memory MongoDB.

### Retry rules

- Clients retry only network-safe GET requests automatically. Mutation retry requires its original Idempotency-Key.
- Retry transient transaction errors with bounded server retries and fresh sessions; never retry validation, ownership, duplicate-key slot conflicts, or invalid state transitions.
- Webhooks acknowledge only after durable idempotent event storage/processing. Duplicate events return a successful acknowledgement with no duplicate state change.
- The expired-hold job is safe to run more than once because it filters on HELD plus holdExpiresAt <= now.

The optional releaseExpiredHolds job is operational cleanup only. Availability reads may display expired HELD slots as releasable, but booking must always use the authoritative conditional write above; no background timer is part of the correctness proof.

## 10. **AI Integration Strategy (if included in P1)**

P1 may add a symptom-to-speciality helper, but it must be framed as a non-diagnostic navigation aid. It can return a small allow-listed JSON shape:

    { suggestedSpecialities: [string], questionsToAsk: [string], safetyNotice: string }

Hard boundaries:

- It cannot create bookings, change availability, set priority, recommend medication, generate a diagnosis, alter a payment, or write a prescription without a doctor’s authored review.
- The service supplies a fixed system prompt, treats all user text as untrusted data, disables tool/action access, limits input/output length, and validates the model result with Zod against an allow-list of known specialities.
- Prompt injection or malformed model output produces a harmless fallback: “Unable to suggest a speciality. Browse doctors or contact a qualified professional.” It does not expose prompts, API errors, or secrets.
- Minimize data: show a consent notice, send no account/profile identifiers, redact obvious contact data, do not log raw symptoms, and document provider retention settings before enabling it.
- Always show: “This is not medical advice or a diagnosis. If this may be an emergency, contact local emergency services or a qualified clinician.”
- Rate-limit the endpoint and feature-flag it. Provider outage never blocks normal doctor discovery or booking.

The structured visit-summary assistant follows the same controls but writes a draft only. The doctor must explicitly review/edit/sign it, and deterministic application code controls all records and status transitions.

## 11. **Frontend & Admin/Doctor UI Architecture**

### Patient application

| Page/component | P0 change |
|---|---|
| App shell and routing | Correct casing imports, add public/protected route boundaries, 404 page, global request error handling, accessible skip/focus behavior, and role-appropriate redirect after login. |
| Auth | Register/login with field errors, loading state, generic credential error, logout/session expiry behavior, and no token logging. |
| Doctors | Debounced server search, speciality/availability filters, sort, pagination, empty/error/loading state, and cards with semantic links. |
| Doctor detail/Appointment | Fetch a public doctor profile and server slots, display timezone, disabled unavailable slots, hold timer, price from API, and idempotent confirm/pay flow. Never derive slots locally. |
| My appointments | Status badge and timeline, detail drawer, cancel/reschedule eligibility, policy explanation, payment/refund state, retryable payment-safe state, and PDF download after completion. |
| Notification center | Bell unread count, paginated list, mark read, deep link to appointment. |
| My profile | Local form draft, validate before submit, cancel/reset, upload policy hint, image preview cleanup, and optimistic state only after server success. |

### Admin and Doctor application

| Area | P0 change |
|---|---|
| Auth/layout | Collapse AdminContext, DoctorContext, and generic AppContext into role-aware auth/API state. Separate AdminLayout and DoctorLayout with route guards and forbidden/not-found state. |
| Admin dashboard | Date range, totals from aggregation, paid revenue/net refunds, cancellation/no-show rate, upcoming load, recent event timeline; show data freshness and empty state. |
| Doctor management | Paginated doctor list, create/edit validation, enable/disable reason, non-destructive schedule/leave workflow, and audited changes. |
| Appointment operations | Filter by date/status/doctor, status timeline, policy-aware cancellation/reschedule override with reason, and no direct boolean toggles. |
| Doctor dashboard | Today/upcoming appointments, own completed/no-show/cancellation metrics, schedule link, and no earnings calculated in the browser. |
| Consultation | Assigned doctor only: record notes/prescription, complete/no-show with confirmation, then expose generated PDF state. |
| Audit log | Admin-filterable entity/actor/action/date log. Restrict safe metadata; never render passwords, token data, raw payment payloads, or raw sensitive notes. |

Use one Axios client per frontend with a response interceptor for normalized API errors. Use explicit loading/empty/error components rather than blank screens or console output. Meet baseline accessibility: label every input, use button/link elements for actions, keyboard-operation support, visible focus, useful image alt text, color-plus-text status, sufficient contrast, and mobile layouts at 320px.

## 12. **Testing Strategy & Required Scenarios**

| Layer | Scenario | Expected outcome |
|---|---|---|
| Unit | Money/date/time-zone helpers | Integer minor-unit fees and UTC/time-zone conversion remain correct at DST boundary examples. |
| Unit | Validation schemas | Invalid ObjectIds, unbounded strings, malformed address JSON, unsupported filters, negative fees, invalid schedules, and unsafe uploads are rejected. |
| Unit | Appointment transition service | Every permitted transition succeeds and every forbidden state/actor pair raises the documented 409/403. |
| Unit | Cancellation/refund policy | 120-minute boundary, payment state, admin override, repeated cancel, and no-show rules produce correct actions. |
| Unit | JWT/RBAC | Expired, wrong issuer/audience, malformed, wrong-role, inactive-account, and token-version-mismatch tokens fail safely. |
| Integration | Auth/profile | Register/login returns no password; patient cannot read/update another profile; rate limiter returns 429 after configured threshold. |
| Integration | Discovery/schedule | Public projection hides internal fields; pagination is stable; break/leave/past/off-grid slots never appear. |
| Integration | Concurrency | Send 25-100 simultaneous bookings for the exact doctor/start. Exactly one reservation/appointment exists; every other call is 409; no duplicate audit/notification records. |
| Integration | Idempotency | Replaying the same booking/cancel/payment request with same key returns original result; changing payload for key returns 409. |
| Integration | Payment webhook | Invalid signature, wrong amount/currency/order, duplicate event, event after hold expiry, and wrong appointment owner cannot confirm a booking. Valid signed event confirms once. |
| Integration | RBAC | Patient cannot access admin/doctor data, doctor accesses only assigned appointment, admin override is audited, and cross-account payment order creation is forbidden. |
| Integration | Uploads | Oversize/wrong MIME/spoofed image fails; valid image applies transformed URL; no original filename/credential logs. |
| Integration | Prescription/PDF | Only assigned doctor can create it; patient can download only own final summary; unauthenticated/cross-patient requests fail. |
| UI | Patient flow | Register -> filter -> reserve -> sandbox payment -> notification -> cancel/reschedule -> completed PDF with loading/error/empty states. |
| UI | Admin/doctor flow | Login role redirect, schedule leave, own appointment operation, analytics filters, audit visibility, mobile keyboard navigation. |
| Regression | Lint/format/build | frontend and admin lint are zero errors/warnings; backend lint/test scripts pass; production builds pass on Linux in CI. |

Use test fixtures that are plainly synthetic. Seed each test with isolated database names/data. The concurrency suite must inspect both appointments and availabilitySlots after requests; a response-only assertion is not sufficient.

## 13. **Deployment Strategy**

Deploy backend to Render, patient frontend to Vercel, admin frontend to a separate Vercel project, database to MongoDB Atlas, and media to Cloudinary. Razorpay remains in test mode until an authorized production change. This keeps the project simple and recognizably deployable.

Environment contract (values never committed):

| Workspace | Required variables |
|---|---|
| backend | NODE_ENV, PORT, MONGODB_URI, JWT_SECRET, JWT_ISSUER, JWT_AUDIENCE, CORS_ALLOWED_ORIGINS, CLOUDINARY_NAME, CLOUDINARY_API_KEY, CLOUDINARY_SECRET_KEY, RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, RAZORPAY_WEBHOOK_SECRET, APP_TIMEZONE, HOLD_MINUTES, CANCELLATION_WINDOW_MINUTES, LOG_LEVEL. SMTP variables are P1-only. |
| frontend | VITE_API_BASE_URL, VITE_RAZORPAY_KEY_ID. The Razorpay publishable key may be exposed; no secret may have a VITE_ prefix. |
| admin | VITE_API_BASE_URL only. |

Deployment checklist:

- Restore/initialize Git, confirm .env and all node_modules paths are ignored, rotate any shared secret, and commit only .env.example.
- Run npm ci, lint, test, and production build in each workspace from a Linux CI runner.
- Set exact Vercel origins in CORS_ALLOWED_ORIGINS; do not use wildcard CORS with credentials.
- Configure Atlas network access and indexes, run seed/migration only after backup, and verify replica-set transaction support.
- Configure Cloudinary folder and Razorpay signed webhook URL. Send a provider test event and verify duplicate delivery does not duplicate payment/notification records.
- Expose GET /api/v1/health for liveness and GET /api/v1/readiness for database/config readiness without secrets. Verify response after deploy, together with login, one booking, one duplicate booking, webhook confirmation, cancellation, PDF authorization, and log redaction.
- Configure platform health checks, environment secrets, build commands, start command, and graceful shutdown. Do not log configuration values.

Deployment artifacts are explicit P0 work:

- frontend/vercel.json and admin/vercel.json each rewrite all non-asset paths to /index.html, so refreshing a nested React Router URL such as /my-appointments or /doctor-dashboard does not return a Vercel 404.
- render.yaml defines the backend service, Node 22 runtime/build/start command, health endpoint, and secret references. It must not contain real values.
- Each package.json declares engines.node: 22.x. Any CI setup uses the same Node 22 major through its setup step; do not let local Node version choose production behavior accidentally.
- VITE_API_BASE_URL is required in each browser build. There is no localhost fallback in source/config, and a production build fails configuration validation if the API origin is absent or not HTTPS where required.
- backend/scripts/simulateRazorpayWebhook.js is development-only. It exits before doing anything when NODE_ENV is production, signs a realistic fixture with RAZORPAY_WEBHOOK_SECRET, and invokes the real webhook endpoint. There is no test-only bypass endpoint or bypassed signature branch.

## 14. **Step-by-Step Phased Implementation Plan**

### Antigravity execution rules

The phase cards below supersede the broad historical phases retained later in this section. They are intentionally limited to three to five functional files plus PROGRESS.md, so a fresh Antigravity session cannot accidentally refactor unrelated UI or inspect secrets/lockfiles. A later phase may re-open an earlier file only when that file is explicitly in the later scope. No phase authorizes reading node_modules, any lockfile, or any .env file.

All backend files created in phases 2-11 must begin with the required three-line responsibility comment. Each mutation route documents its HTTP status/result contract in the controller/service comment and uses safe parsed scalar filters only. Do not implement the optional AI feature in any P0 phase.

### Phase 0 — Antigravity handoff and architecture documentation

**Goal and interview value:** Establish a safe, reproducible handoff with the non-clinical boundaries and architecture language that will anchor every later design decision.

**Strict File Scope (5 files):**

- [READ-ONLY/REFACTOR] PROGRESS.md
- [REFACTOR] .antigravityignore
- [NEW] .env.example
- [NEW] docs/architecture-and-threat-model.md
- [READ-ONLY] PLAN.md

**Concrete implementation steps:**

1. Confirm .antigravityignore excludes dependencies, lockfiles, .env files, build output, logs, generated PDFs, and uploads.
2. Add name-only placeholders to the root .env.example; do not read, copy, compare, or change any real .env value.
3. Write the architecture/threat document with synthetic-data/no-clinical-claim boundary, actors, trust boundaries, P0 sessionStorage decision, atomic-slot rationale, and known risk register.
4. Tick Phase 0 and add the verification result to PROGRESS.md.

**Verification check:** PowerShell: Get-Content .antigravityignore; Get-Content .env.example; Get-Content docs/architecture-and-threat-model.md. Manually confirm no secret value is present.

**Copy-paste Antigravity prompt:**

> Read ONLY the exact files listed below. Do NOT scan unrelated folders, node_modules, lockfiles, or .env files, and do NOT rewrite working UI code unless specified. Allowed files: PROGRESS.md [REFACTOR], .antigravityignore [REFACTOR], .env.example [NEW], docs/architecture-and-threat-model.md [NEW], PLAN.md [READ-ONLY]. Implement Phase 0 only: verify/adjust the secrets-safe Antigravity ignore file, create a placeholder-only environment contract, and write an architecture/threat note that states synthetic-data/no-clinical boundaries, sessionStorage P0 trade-off, and atomic slot trust boundary. Do not inspect real .env values. Run: Get-Content .antigravityignore; Get-Content .env.example; Get-Content docs/architecture-and-threat-model.md. Report pass/fail truthfully, tick Phase 0, and add a brief note to PROGRESS.md.

### Phase 1 — Node and deployment manifest guardrails

**Goal and interview value:** Make runtime behavior deterministic across laptop, Vercel, Render, and CI before application logic changes.

**Strict File Scope (5 files):**

- [READ-ONLY/REFACTOR] PROGRESS.md
- [REFACTOR] backend/package.json
- [REFACTOR] frontend/package.json
- [REFACTOR] admin/package.json
- [NEW] admin/vercel.json

**Concrete implementation steps:**

1. Add engines.node: 22.x to all three manifests and document Node 22 as the only supported runtime.
2. Add only lean planned API/test/quality dependencies and scripts; do not install packages or alter any lockfile in this phase.
3. Make admin/vercel.json an SPA rewrite to /index.html; do not hardcode an API URL.
4. Tick Phase 1 and record the chosen Node major in PROGRESS.md.

**Verification check:** PowerShell: node --version; npm --prefix backend pkg get engines; npm --prefix frontend pkg get engines; npm --prefix admin pkg get engines; Get-Content admin/vercel.json.

**Copy-paste Antigravity prompt:**

> Read ONLY the exact files listed below. Do NOT scan unrelated folders, node_modules, lockfiles, or .env files, and do NOT rewrite working UI code unless specified. Allowed files: PROGRESS.md [REFACTOR], backend/package.json [REFACTOR], frontend/package.json [REFACTOR], admin/package.json [REFACTOR], admin/vercel.json [NEW]. Implement Phase 1 only. Pin engines.node to 22.x, add minimal planned scripts/dependencies without installing them or touching lockfiles, and add an admin SPA rewrite that serves /index.html for nested routes. Do not add localhost production fallbacks. Run the exact verification command from PLAN.md, report pass/fail truthfully, tick Phase 1, and add a brief note to PROGRESS.md.

**Manual prerequisite before Phase 2+:** run `npm install` in `backend/`, `frontend/`, and `admin/` after Phase 1 updates package.json.

### Phase 2 — Safe Express bootstrap and Render declaration

**Goal and interview value:** Demonstrate fail-fast configuration, safe startup, graceful shutdown, and deployability instead of a tutorial server that listens before dependencies are ready.

**Strict File Scope (5 functional files + PROGRESS.md):**

- [READ-ONLY/REFACTOR] PROGRESS.md
- [NEW] backend/app.js
- [REFACTOR] backend/server.js
- [NEW] backend/config/applicationConfig.js
- [REFACTOR] backend/config/mongodb.js
- [NEW] render.yaml

**Concrete implementation steps:**

1. Move Express construction into app.js; configure JSON size limits, Helmet, exact-origin CORS, request IDs, safe central errors, and health/readiness routes there.
2. Parse required configuration in applicationConfig.js without printing values; reject missing production API origin and do not supply localhost defaults.
3. Refactor mongodb.js and make server.js await its connection/readiness before listen, then perform graceful shutdown.
4. Add Render service/build/start/health metadata with Node 22 and secret references only.

**Verification check:** PowerShell: node --check backend/app.js; node --check backend/server.js; node --check backend/config/applicationConfig.js; node --check backend/config/mongodb.js; Get-Content render.yaml.

**Copy-paste Antigravity prompt:**

> Read ONLY the exact files listed below. Do NOT scan unrelated folders, node_modules, lockfiles, or .env files, and do NOT rewrite working UI code unless specified. Allowed files: PROGRESS.md [REFACTOR], backend/app.js [NEW], backend/server.js [REFACTOR], backend/config/applicationConfig.js [NEW], backend/config/mongodb.js [REFACTOR], render.yaml [NEW]. Implement Phase 2 only. Build an Express 5 app factory with Helmet, exact CORS allow-list, JSON size limit, request ID, safe error responses, and health/readiness; make startup fail fast and await MongoDB readiness; add Render Node 22/health config without secrets. Use Zod validation later; do not mutate req.query or add legacy sanitizers. Run the listed node --check commands, report pass/fail truthfully, tick Phase 2, and add a brief note to PROGRESS.md.

### Phase 3 — Accounts and domain-error foundation

**Goal and interview value:** Establish normalized accounts and safe errors before authorization or scheduling can accidentally leak data.

**Strict File Scope (5 files):**

- [READ-ONLY/REFACTOR] PROGRESS.md
- [REFACTOR] backend/models/userModel.js
- [REFACTOR] backend/models/doctorModel.js
- [NEW] backend/services/authService.js
- [NEW] backend/utils/appError.js

**Concrete implementation steps:**

1. Normalize/validate email, password-hash, role, active, tokenVersion, timestamps, and safe profile fields. Store PATIENT and ADMIN in userModel (role: 'ADMIN' for admins); doctors remain doctorModel records with role DOCTOR. Do not create adminModel or retain plaintext admin credentials as runtime authority.
2. Add the three responsibility lines to authService and AppError. AuthService creates short-lived issuer/audience/role/sub/tokenVersion JWTs; it never exposes password hashes.
3. Define typed AppError status/code/public-message behavior and keep internal causes out of the response.
4. Preserve current synthetic data only through an explicit documented migration/reset decision; do not run a migration in this phase.

**Verification check:** PowerShell: node --check backend/models/userModel.js; node --check backend/models/doctorModel.js; node --check backend/services/authService.js; node --check backend/utils/appError.js.

**Copy-paste Antigravity prompt:**

> Read ONLY the exact files listed below. Do NOT scan unrelated folders, node_modules, lockfiles, or .env files, and do NOT rewrite working UI code unless specified. Allowed files: PROGRESS.md [REFACTOR], backend/models/userModel.js [REFACTOR], backend/models/doctorModel.js [REFACTOR], backend/services/authService.js [NEW], backend/utils/appError.js [NEW]. Implement Phase 3 only. Normalize account data, add role/active/tokenVersion/timestamps, create short-lived role-bearing JWT logic, and define safe typed AppError behavior. Add the required 3-line responsibility comments to new backend files. Do not read real .env values, issue refresh cookies, or migrate data. Run the listed node --check commands, report pass/fail truthfully, tick Phase 3, and add a brief note to PROGRESS.md.

### Phase 4 — Auth and RBAC HTTP boundary

**Goal and interview value:** Turn identity rules into auditable HTTP behavior so hidden UI controls are never mistaken for authorization.

**Strict File Scope (5 functional files + PROGRESS.md):**

- [READ-ONLY/REFACTOR] PROGRESS.md
- [NEW] backend/controllers/authController.js
- [NEW] backend/middlewares/auth.js
- [NEW] backend/validators/auth.js
- [NEW] backend/validators/common.js
- [NEW] backend/routes/v1/authRoutes.js

**Concrete implementation steps:**

1. Add register/login endpoints returning 201/200 and generic invalid-credential responses; rate-limit integration belongs to app.js behavior.
2. Use Authorization: Bearer only. authenticate verifies expiry/issuer/audience/role/token version; requireRole enforces PATIENT, DOCTOR, or ADMIN.
3. Add common.js for the standard API error envelope and shared scalar parsers. Parse request body with Zod into new values; never mutate req.query or pass raw objects to Mongoose.
4. Return { code, message, requestId, fieldErrors? } for failures, never a 200 success:false envelope.

**Verification check:** PowerShell: node --check backend/controllers/authController.js; node --check backend/middlewares/auth.js; node --check backend/validators/auth.js; node --check backend/validators/common.js; node --check backend/routes/v1/authRoutes.js.

**Copy-paste Antigravity prompt:**

> Read ONLY the exact files listed below. Do NOT scan unrelated folders, node_modules, lockfiles, or .env files, and do NOT rewrite working UI code unless specified. Allowed files: PROGRESS.md [REFACTOR], backend/controllers/authController.js [NEW], backend/middlewares/auth.js [NEW], backend/validators/auth.js [NEW], backend/validators/common.js [NEW], backend/routes/v1/authRoutes.js [NEW]. Implement Phase 4 only. Add Zod-authenticated register/login routes and Authorization Bearer RBAC using the Phase 3 service. Contract: success 201/200; unauthorized 401; role denial 403; validation 422; public error envelope exactly { code, message, requestId, fieldErrors? }. Add 3-line comments to new backend files. Run the listed node --check commands, report pass/fail truthfully, tick Phase 4, and add a brief note to PROGRESS.md.

### Phase 5 — Availability and appointment persistence

**Goal and interview value:** Replace mutable doctor slot JSON and contradictory appointment booleans with database-enforced lifecycle data.

**Strict File Scope (5 files):**

- [READ-ONLY/REFACTOR] PROGRESS.md
- [NEW] backend/models/availabilitySlotModel.js
- [REFACTOR] backend/models/appointmentModel.js
- [NEW] backend/constants/appointmentStates.js
- [NEW] backend/services/availabilityService.js

**Concrete implementation steps:**

1. Implement the exact AvailabilitySlot and Appointment status/index contracts in Section 7, including unique doctorId/startAt and partial activeReservationKey uniqueness.
2. Availability service validates schedule-derived UTC slots, materializes only a bounded future horizon, and uses a schedule version.
3. Remove slots_booked as booking authority; retain only a documented synthetic-data migration/reset compatibility path.
4. Add responsibility comments and no raw-client Mongoose filters.

**Verification check:** PowerShell: node --check backend/models/availabilitySlotModel.js; node --check backend/models/appointmentModel.js; node --check backend/constants/appointmentStates.js; node --check backend/services/availabilityService.js.

**Copy-paste Antigravity prompt:**

> Read ONLY the exact files listed below. Do NOT scan unrelated folders, node_modules, lockfiles, or .env files, and do NOT rewrite working UI code unless specified. Allowed files: PROGRESS.md [REFACTOR], backend/models/availabilitySlotModel.js [NEW], backend/models/appointmentModel.js [REFACTOR], backend/constants/appointmentStates.js [NEW], backend/services/availabilityService.js [NEW]. Implement Phase 5 only using the Section 7 enum/index contracts. AvailabilitySlot must have unique { doctorId, startAt }; Appointment must use one status enum, minor-unit fee fields, and the partial activeReservationKey unique index. Do not implement an endpoint or payment yet. Run the listed node --check commands, report pass/fail truthfully, tick Phase 5, and add a brief note to PROGRESS.md.

### Phase 6 — Doctor discovery and safe uploads

**Goal and interview value:** Make public discovery minimal, paginated, and schedule-aware while closing the current arbitrary-file-upload hole.

**Strict File Scope (5 functional files + PROGRESS.md):**

- [READ-ONLY/REFACTOR] PROGRESS.md
- [REFACTOR] backend/controllers/doctorController.js
- [NEW] backend/validators/doctor.js
- [NEW] backend/routes/v1/doctorRoutes.js
- [REFACTOR] backend/middlewares/multer.js
- [REFACTOR] backend/config/cloudinary.js

**Concrete implementation steps:**

1. Add public GET /api/v1/doctors and GET /api/v1/doctors/:doctorId/slots with allow-listed speciality/query/page/limit and only public projections.
2. Generate slots from AvailabilitySlot/schedule data; do not return slots_booked, credentials, patient data, or operational fields.
3. Refactor Multer and Cloudinary configuration to a one-image <=2 MB JPEG/PNG/WebP allow-list with controlled name/storage, MIME/signature checks where feasible, transformations, and no original-filename trust.
4. Return 422 validation, 404 missing doctor, and 200 paginated/slot responses with safe fields.

**Verification check:** PowerShell: node --check backend/controllers/doctorController.js; node --check backend/validators/doctor.js; node --check backend/routes/v1/doctorRoutes.js; node --check backend/middlewares/multer.js; node --check backend/config/cloudinary.js.

**Copy-paste Antigravity prompt:**

> Read ONLY the exact files listed below. Do NOT scan unrelated folders, node_modules, lockfiles, or .env files, and do NOT rewrite working UI code unless specified. Allowed files: PROGRESS.md [REFACTOR], backend/controllers/doctorController.js [REFACTOR], backend/validators/doctor.js [NEW], backend/routes/v1/doctorRoutes.js [NEW], backend/middlewares/multer.js [REFACTOR], backend/config/cloudinary.js [REFACTOR]. Implement Phase 6 only. Add public paginated doctor discovery and server slot reads; exclude internal/PII fields. Harden one-image upload/Cloudinary flow to <=2 MB JPEG/PNG/WebP with no trusted original filename. Use typed parsed filters, no raw req.query, and documented 200/404/422 results. Run the listed node --check commands, report pass/fail truthfully, tick Phase 6, and add a brief note to PROGRESS.md.

### Phase 7 — Idempotency, audit, and non-authoritative cleanup

**Goal and interview value:** Make retries/replays explainable and observable without relying on a background worker for correctness.

**Strict File Scope (5 files):**

- [READ-ONLY/REFACTOR] PROGRESS.md
- [NEW] backend/models/idempotencyKeyModel.js
- [NEW] backend/models/auditEventModel.js
- [NEW] backend/services/auditService.js
- [NEW] backend/jobs/releaseExpiredHolds.js

**Concrete implementation steps:**

1. Implement exact Section 7 unique/TTL idempotency and append-only audit contracts.
2. Export idempotency/audit contracts for the following booking phase; same key/same request replays response, same key/different request conflicts.
3. Make releaseExpiredHolds safe to run repeatedly but document that the following booking phase’s conditional write is authoritative even when Render sleeps.
4. Audit actor, entity, action, request ID, and safe before/after metadata only—never credentials, raw webhook body, notes, or PII-heavy snapshots.

**Verification check:** PowerShell: node --check backend/models/idempotencyKeyModel.js; node --check backend/models/auditEventModel.js; node --check backend/services/auditService.js; node --check backend/jobs/releaseExpiredHolds.js.

**Copy-paste Antigravity prompt:**

> Read ONLY the exact files listed below. Do NOT scan unrelated folders, node_modules, lockfiles, or .env files, and do NOT rewrite working UI code unless specified. Allowed files: PROGRESS.md [REFACTOR], backend/models/idempotencyKeyModel.js [NEW], backend/models/auditEventModel.js [NEW], backend/services/auditService.js [NEW], backend/jobs/releaseExpiredHolds.js [NEW]. Implement Phase 7 only. Use the Section 7 unique actorId/route/key + TTL contract and append-only audits. The cleanup job may release expired HELD slots idempotently but must not be relied upon for booking correctness. Do not log PII/secrets. Run the listed node --check commands, report pass/fail truthfully, tick Phase 7, and add a brief note to PROGRESS.md.

### Phase 8 — Atomic booking, cancellation, and rescheduling

**Goal and interview value:** Build the most defensible portion of the project: a state machine that cannot double-book under concurrent requests.

**Strict File Scope (5 files):**

- [READ-ONLY/REFACTOR] PROGRESS.md
- [NEW] backend/services/appointmentService.js
- [NEW] backend/controllers/appointmentController.js
- [NEW] backend/validators/appointment.js
- [NEW] backend/routes/v1/appointmentRoutes.js

**Concrete implementation steps:**

1. Add patient booking, cancel, and reschedule endpoints using Authorization Bearer/PATIENT and explicit 201/200/409/422 contracts.
2. Import the Phase 7 idempotency/audit contracts. In the service transaction, use the authoritative lazy-hold filter from Section 9: AVAILABLE or expired HELD can become the requester’s new HELD slot in one conditional write.
3. Calculate fee/currency from server Doctor data, enforce cancellation window/ownership/state, and hold target before releasing old slot on reschedule.
4. Reject invalid terminal transitions; do not use cancelled/payment/isCompleted booleans or client-reported amount/status.

**Verification check:** PowerShell: node --check backend/services/appointmentService.js; node --check backend/controllers/appointmentController.js; node --check backend/validators/appointment.js; node --check backend/routes/v1/appointmentRoutes.js.

**Copy-paste Antigravity prompt:**

> Read ONLY the exact files listed below. Do NOT scan unrelated folders, node_modules, lockfiles, or .env files, and do NOT rewrite working UI code unless specified. Allowed files: PROGRESS.md [REFACTOR], backend/services/appointmentService.js [NEW], backend/controllers/appointmentController.js [NEW], backend/validators/appointment.js [NEW], backend/routes/v1/appointmentRoutes.js [NEW]. Implement Phase 8 only. Add PATIENT booking/cancel/reschedule routes using the Phase 7 idempotency/audit contracts. Booking must atomically claim AVAILABLE or expired HELD with findOneAndUpdate, then create HELD appointment data transactionally. Server computes fee; cancellation/reschedule enforce ownership/window/status and return 201/200/409/422. Add 3-line comments. Run the listed node --check commands, report pass/fail truthfully, tick Phase 8, and add a brief note to PROGRESS.md.

### Phase 9 — Razorpay persistence and local webhook simulation

**Goal and interview value:** Separate money state from appointment state and prove local webhook behavior without an insecure test bypass.

**Strict File Scope (5 files):**

- [READ-ONLY/REFACTOR] PROGRESS.md
- [NEW] backend/models/paymentModel.js
- [NEW] backend/config/razorpay.js
- [NEW] backend/services/paymentAndNotificationService.js
- [NEW] backend/scripts/simulateRazorpayWebhook.js

**Concrete implementation steps:**

1. Implement the exact Payment indexes/statuses from Section 7 and initialize Razorpay only after configuration validation.
2. Service creates owner-scoped provider orders using appointment feeMinor/currency, not browser amount; it exposes signature verification and notification-outbox creation contracts for Phase 10.
3. The local simulator exits non-zero when NODE_ENV is production, reads only its declared development environment at runtime, signs a realistic fixture using RAZORPAY_WEBHOOK_SECRET, and calls the normal webhook URL.
4. Do not add a fake “mark paid” endpoint or browser-success shortcut.

**Verification check:** PowerShell: node --check backend/models/paymentModel.js; node --check backend/config/razorpay.js; node --check backend/services/paymentAndNotificationService.js; node --check backend/scripts/simulateRazorpayWebhook.js.

**Copy-paste Antigravity prompt:**

> Read ONLY the exact files listed below. Do NOT scan unrelated folders, node_modules, lockfiles, or .env files, and do NOT rewrite working UI code unless specified. Allowed files: PROGRESS.md [REFACTOR], backend/models/paymentModel.js [NEW], backend/config/razorpay.js [NEW], backend/services/paymentAndNotificationService.js [NEW], backend/scripts/simulateRazorpayWebhook.js [NEW]. Implement Phase 9 only. Payment uses server feeMinor/currency and Section 7 unique provider indexes. Add a NODE_ENV=production-guarded local webhook simulator that signs a realistic payload with RAZORPAY_WEBHOOK_SECRET and calls the real endpoint; add no payment bypass. Run the listed node --check commands, report pass/fail truthfully, tick Phase 9, and add a brief note to PROGRESS.md.

### Phase 10 — Signed webhook, in-app notification, and core-flow test

**Goal and interview value:** Finish the Core MVP with the proof that payment completion and notification delivery survive replay and concurrency.

**Strict File Scope (5 files):**

- [READ-ONLY/REFACTOR] PROGRESS.md
- [NEW] backend/controllers/paymentAndNotificationController.js
- [NEW] backend/routes/v1/paymentAndNotificationRoutes.js
- [NEW] backend/models/notificationModel.js
- [NEW] backend/tests/integration/coreBookingPayment.test.js

**Concrete implementation steps:**

1. Define the raw-body signed webhook handler and route contract; Phase 11 mounts it before express.json(), while normal endpoints remain JSON.
2. Verify signature with timing-safe comparison, provider event/order/amount/currency/appointment state, then confirm once in a transaction and create deduplicated Notification records.
3. Add recipient-scoped in-app notification list/mark-read endpoints. A browser payment callback may refresh UI but cannot confirm payment.
4. Write one integration suite using a replica set that proves RBAC rejection, 25+ concurrent booking attempts yielding one winner, idempotent retries, bad/duplicate webhook rejection/handling, and one notification per event.

**Verification check:** PowerShell: npm --prefix backend run test:integration -- coreBookingPayment; then run the development-only webhook simulator against the local server. Both must pass before the Core MVP Stop Line is checked.

**Copy-paste Antigravity prompt:**

> Read ONLY the exact files listed below. Do NOT scan unrelated folders, node_modules, lockfiles, or .env files, and do NOT rewrite working UI code unless specified. Allowed files: PROGRESS.md [REFACTOR], backend/controllers/paymentAndNotificationController.js [NEW], backend/routes/v1/paymentAndNotificationRoutes.js [NEW], backend/models/notificationModel.js [NEW], backend/tests/integration/coreBookingPayment.test.js [NEW]. Implement Phase 10 only. Webhook contract: raw body, timing-safe Razorpay signature, checked provider event/order/amount/currency/appointment, transactional confirm, idempotent duplicate success, no browser confirmation authority. Add recipient-only notification list/read endpoints and a replica-set integration test proving RBAC, 25+ booking race one-winner, idempotency, webhook replay safety, and one notification. Do not mount routes in app.js in this phase; Phase 11 does that. Run the exact Phase 10 verification, report pass/fail truthfully, tick Phase 10, and add a brief note to PROGRESS.md.

### Phase 11 — Core route wiring and synthetic seed

**Goal and interview value:** Make the verified services reachable through one deliberate application composition root and provide repeatable synthetic demo data.

**Strict File Scope (3 files):**

- [READ-ONLY/REFACTOR] PROGRESS.md
- [REFACTOR] backend/app.js
- [NEW] backend/scripts/seed.js

**Concrete implementation steps:**

1. Mount authRoutes, doctorRoutes, appointmentRoutes, and paymentAndNotificationRoutes in app.js using their known /api/v1 prefixes; defer clinicRoutes until Phase 12.
2. Mount the Razorpay webhook path with express.raw({ type: 'application/json' }) **before** express.json(); JSON parsing applies to normal routes only.
3. Add a repeatable, explicit synthetic-only seed script for one ADMIN userModel account, one DOCTOR, one PATIENT, and initial availability slots. It must refuse a production environment and must never read/write real patient data.
4. Keep app.js as the only composition root; do not add bypass/test-only endpoints.

**Verification check:** PowerShell: node --check backend/app.js; node --check backend/scripts/seed.js; npm --prefix backend run seed. Manual: confirm the webhook route is registered before JSON parsing and the seeded accounts/slots are synthetic.

**Copy-paste Antigravity prompt:**

> Read ONLY the exact files listed below. Do NOT scan unrelated folders, node_modules, lockfiles, or .env files, and do NOT rewrite working UI code unless specified. Allowed files: PROGRESS.md [REFACTOR], backend/app.js [REFACTOR], backend/scripts/seed.js [NEW]. Implement Phase 11 only. Mount authRoutes, doctorRoutes, appointmentRoutes, and paymentAndNotificationRoutes; defer clinicRoutes. Mount the raw Razorpay webhook route before express.json() and normal JSON routes after it. Add a production-guarded synthetic-only seed for one ADMIN user, one doctor, one patient, and initial slots. Add no bypass routes. Run the exact verification, report pass/fail truthfully, tick Phase 11, and add a brief note to PROGRESS.md.

### Core MVP Stop Line

Do not begin Phase 12 when any Phase 0-11 verification is red. At this point, deploy the core backend demo and rehearse the concurrency/webhook story. The remaining work is valuable P0 polish, but it must not weaken the demonstrated reliability core.

### Phase 12 — Post-MVP P0 consultation, prescription, and analytics

**Goal and interview value:** Add meaningful domain depth after reliability is proven, with doctor-authored outputs and aggregation-backed dashboards.

**Strict File Scope (5 functional files + PROGRESS.md):**

- [READ-ONLY/REFACTOR] PROGRESS.md
- [NEW] backend/models/prescriptionModel.js
- [NEW] backend/services/consultationAnalyticsService.js
- [NEW] backend/controllers/clinicController.js
- [NEW] backend/routes/v1/clinicRoutes.js
- [REFACTOR] backend/app.js

**Concrete implementation steps:**

1. Add assigned-doctor-only consultation completion/no-show/prescription actions and patient-owned final summary authorization.
2. Implement aggregation-based date-range metrics for paid revenue, refunds, cancellation rate, no-show rate, and upcoming load; never calculate dashboard totals by reversing/loading every record in memory.
3. Add ADMIN and DOCTOR route guards and safe audit references, then mount clinicRoutes in app.js. Keep generated PDF rendering as a later bounded extension of the same record, not a client-trusted document.
4. Keep medical content as doctor-authored structured notes; no AI/diagnosis behavior is added.

**Verification check:** PowerShell: node --check backend/models/prescriptionModel.js; node --check backend/services/consultationAnalyticsService.js; node --check backend/controllers/clinicController.js; node --check backend/routes/v1/clinicRoutes.js; node --check backend/app.js.

**Copy-paste Antigravity prompt:**

> Read ONLY the exact files listed below. Do NOT scan unrelated folders, node_modules, lockfiles, or .env files, and do NOT rewrite working UI code unless specified. Allowed files: PROGRESS.md [REFACTOR], backend/models/prescriptionModel.js [NEW], backend/services/consultationAnalyticsService.js [NEW], backend/controllers/clinicController.js [NEW], backend/routes/v1/clinicRoutes.js [NEW], backend/app.js [REFACTOR]. Implement Phase 12 only. Add assigned-doctor consultation/prescription actions, patient-authorized final-record access, and aggregation-backed ADMIN/DOCTOR analytics; mount clinicRoutes in app.js. Do not add AI, diagnosis, client-side revenue math, or PDF rendering yet. Run the listed node --check commands, report pass/fail truthfully, tick Phase 12, and add a brief note to PROGRESS.md.

### Phase 13 — Frontend build and login fixes

**Goal and interview value:** Remove deployment-only import failures and make login state use the documented P0 session strategy before deeper booking screens change.

**Strict File Scope (4 files):**

- [READ-ONLY/REFACTOR] PROGRESS.md
- [REFACTOR] frontend/src/App.jsx
- [REFACTOR] frontend/src/pages/Login.jsx
- [REFACTOR] admin/src/pages/Login.jsx

**Concrete implementation steps:**

1. Correct frontend App.jsx imports to the exact on-disk Contact.jsx and Navbar.jsx casing so Linux/Vercel builds resolve them.
2. Change successful patient/admin/doctor login writes from localStorage to sessionStorage and preserve immediate context state updates.
3. Do not alter booking UI, route layouts, or API response contracts here; subsequent patient/staff phases standardize protected calls to Authorization: Bearer.

**Verification check:** PowerShell: npm --prefix frontend run build; npm --prefix admin run build. Manual: login in each app, refresh the same tab, and confirm the token is in sessionStorage rather than localStorage.

**Copy-paste Antigravity prompt:**

> Read ONLY the exact files listed below. Do NOT scan unrelated folders, node_modules, lockfiles, or .env files, and do NOT rewrite working UI code unless specified. Allowed files: PROGRESS.md [REFACTOR], frontend/src/App.jsx [REFACTOR], frontend/src/pages/Login.jsx [REFACTOR], admin/src/pages/Login.jsx [REFACTOR]. Implement Phase 13 only. Correct Linux-sensitive Contact/Navbar import casing in frontend App.jsx. On successful login, write short-lived access tokens to sessionStorage—not localStorage—and update current context state; do not change booking UI or add API fallbacks. Run both build commands and the manual same-tab refresh/storage test, report pass/fail truthfully, tick Phase 13, and add a brief note to PROGRESS.md.

### Phase 14 — Patient booking UI and session integration

**Goal and interview value:** Make the core API demonstrable in the patient UI without returning to client-generated slots, localStorage tokens, or Vercel refresh failures.

**Strict File Scope (5 files):**

- [READ-ONLY/REFACTOR] PROGRESS.md
- [NEW] frontend/vercel.json
- [REFACTOR] frontend/src/context/AppContext.jsx
- [REFACTOR] frontend/src/pages/Appointment.jsx
- [REFACTOR] frontend/src/pages/MyAppointments.jsx

**Concrete implementation steps:**

1. Add SPA rewrite in frontend/vercel.json and require VITE_API_BASE_URL without a localhost fallback.
2. Change AppContext token persistence from localStorage to sessionStorage and normalize Authorization: Bearer request headers/session expiry.
3. Appointment reads server slots, sends an Idempotency-Key on booking, shows hold/payment/status failures safely, and never computes availability with browser-local 10:00-21:00 logic.
4. MyAppointments renders canonical status/timeline/cancel/reschedule/payment/notification states with loading, empty, and error handling.

**Verification check:** PowerShell: npm --prefix frontend run lint; npm --prefix frontend run build. Manual: deploy preview, open a nested patient route directly, refresh it, and confirm it does not 404 and same-tab F5 keeps the session until expiry.

**Copy-paste Antigravity prompt:**

> Read ONLY the exact files listed below. Do NOT scan unrelated folders, node_modules, lockfiles, or .env files, and do NOT rewrite working UI code unless specified. Allowed files: PROGRESS.md [REFACTOR], frontend/vercel.json [NEW], frontend/src/context/AppContext.jsx [REFACTOR], frontend/src/pages/Appointment.jsx [REFACTOR], frontend/src/pages/MyAppointments.jsx [REFACTOR]. Implement Phase 14 only. Use VITE_API_BASE_URL with no localhost fallback, sessionStorage short-lived Bearer auth, server-generated slots, a client Idempotency-Key, and canonical appointment statuses. Add SPA rewrite and loading/error/empty states. Run lint/build and the manual nested-refresh/same-tab-F5 test, report pass/fail truthfully, tick Phase 14, and add a brief note to PROGRESS.md.

### Phase 15 — Admin/Doctor session integration and final documentation polish

**Goal and interview value:** Finish a deployment-safe staff demo and leave a codebase whose architecture can be defended clearly in a five-minute interview.

**Strict File Scope (5 files):**

- [READ-ONLY/REFACTOR] PROGRESS.md
- [NEW] README.md
- [REFACTOR] admin/src/context/AdminContext.jsx
- [REFACTOR] admin/src/context/DoctorContext.jsx
- [REFACTOR] admin/src/App.jsx

**Concrete implementation steps:**

1. Migrate admin/doctor session persistence from localStorage to sessionStorage and normalize all protected calls to Authorization: Bearer; remove token/data console logs.
2. Make App route behavior role-aware with explicit 401/403/session-expired views; preserve backend RBAC as the actual authority.
3. README must include an “Interview Walkthrough & Architecture Defense” section: 30-second spoken pitch; five-step Register -> Server Slots -> Atomic Hold -> Signed Webhook Confirm -> Consult/Audit flow; five listed trade-offs; and five expected SDE/backend cross-questions with sharp answers.
4. README must state exact run/build/deploy commands, Node 22, synthetic-data boundary, environment variable names only, Core MVP Stop Line, and P1 AI boundary.

**Verification check:** PowerShell: npm --prefix admin run lint; npm --prefix admin run build; Select-String -Path README.md -Pattern 'Interview Walkthrough & Architecture Defense'. Manual: direct-load a nested admin route on its Vercel deployment after the separately configured admin/vercel.json rewrite from Phase 1, refresh, and verify role handling.

**Copy-paste Antigravity prompt:**

> Read ONLY the exact files listed below. Do NOT scan unrelated folders, node_modules, lockfiles, or .env files, and do NOT rewrite working UI code unless specified. Allowed files: PROGRESS.md [REFACTOR], README.md [NEW], admin/src/context/AdminContext.jsx [REFACTOR], admin/src/context/DoctorContext.jsx [REFACTOR], admin/src/App.jsx [REFACTOR]. Implement Phase 15 only. Use sessionStorage short-lived Bearer auth, role-aware staff routing, no token/data console logs, and explicit session/forbidden states. Add README section “Interview Walkthrough & Architecture Defense” with the required 30-second pitch, five-step flow, five trade-offs, and five Q&A, plus Node 22/run/deploy/synthetic-data/P1-AI notes. Run the exact verification, report pass/fail truthfully, tick Phase 15, and add a brief note to PROGRESS.md.

### Archived broad phase notes — architecture reference only; do not execute these as Antigravity scopes

**Warning:** This legacy reference is non-authoritative and may conflict with the current numbered cards; Antigravity must follow only the active Phase 0-15 scopes above.

#### Archived Phase 0 — Baseline, safety inventory, and repository hygiene

Tasks:

- Back up/export only synthetic MongoDB data; document whether legacy data will be migrated or reset/reseeded.
- Replace empty README.md.txt with README.md, add docs/demo-data-policy.md, and add root/backend/frontend/admin .env.example files with names only.
- Verify git ignores .env, node_modules, dist, coverage, and generated reports; never add current .env files to a commit.
- Rename case/typo-prone frontend/admin files and imports, remove console logging of tokens/password-bearing FormData, and make existing lint green before behavior changes.
- Add baseline package scripts for lint, format:check, test, test:unit, test:integration, seed, and build. Do not install unrelated frontend state libraries.

Files touched:

- README.md.txt [remove/replace], README.md [new], .env.example [new], .gitignore [refactor if needed], docs/demo-data-policy.md [new].
- backend/.env.example, frontend/.env.example, admin/.env.example [new].
- frontend/src/App.jsx, frontend/src/components/Navbar.jsx, frontend/src/pages/Contact.jsx and imports [refactor].
- admin/src/pages/Login.jsx, admin/src/pages/Admin/AllAppointments.jsx, admin/src/pages/Admin/DoctorsList.jsx, admin/src/App.jsx and imports [rename/refactor].
- backend/package.json, frontend/package.json, admin/package.json [refactor].

Acceptance criteria:

- No secret values appear in the repository, documentation, browser build variables, terminal logs, or test fixtures.
- All current lint errors/warnings are resolved or explicitly configured with a documented rationale; the current 7/7 frontend and 13/6 admin findings are zero.
- Linux case-sensitive import check and both production builds pass.

#### Archived Phase 1 — API foundation, configuration, validation, and error model

Tasks:

- Create backend/app.js and reduce server.js to validated bootstrap, DB await, listener, graceful shutdown.
- Validate required environment variables at startup; make Mongo URI/database configuration explicit and add liveness/readiness.
- Add Helmet, strict CORS origins, JSON size limits, rate limiting, request IDs, Pino redaction, 404 middleware, async error wrapper, and centralized AppError handler.
- Establish /api/v1 routes and a documented success/error envelope. Add Zod schemas and a validate middleware for all migrated endpoints.

Files touched:

- backend/server.js [refactor], backend/app.js [new].
- backend/config/env.js, backend/config/logger.js [new]; backend/config/mongodb.js and cloudinary.js [refactor].
- backend/middlewares/requestContext.js, validate.js, errorHandler.js, notFound.js [new].
- backend/utils/appError.js, asyncHandler.js [new].
- backend/routes/v1/indexRoutes.js, healthRoutes.js [new], docs/api-contract.md [new].
- backend/package.json [refactor], backend/tests/integration/health.test.js [new].

Acceptance criteria:

- Missing/invalid required configuration stops startup without printing secret values.
- Health/readiness, unknown-route, validation, 401, 403, 409, 422, and 500 responses use documented statuses/codes/request IDs.
- CORS permits only configured app origins; rate limits and log redaction are proven by tests.

#### Archived Phase 2 — Identity, authorization, and safe uploads

Tasks:

- Add validated patient/doctor/admin auth services and role-bearing short-lived tokens.
- Replace authUser.js, authDoctor.js, and authAdmin.js with authenticate and authorize middleware; move all routes to Authorization: Bearer.
- Add account active/tokenVersion checks and normalized login behavior; seed hashed synthetic admin/doctor/patient accounts.
- Harden image upload validation and Cloudinary upload service; remove direct Multer/Cloudinary calls from controllers.

Files touched:

- backend/models/userModel.js and doctorModel.js [refactor]; ADMIN remains a userModel role, with no adminModel.
- backend/controllers/authController.js [new], backend/services/authService.js and uploadService.js [new].
- backend/middlewares/authenticate.js, authorize.js, upload.js [new/refactor].
- backend/validators/auth.js, common.js [new], backend/routes/v1/authRoutes.js [new].
- backend/scripts/seed.js [new], backend/tests/integration/auth-rbac.test.js and upload.test.js [new].
- frontend/src/api/client.js and admin/src/api/client.js [new], both auth contexts/login views [refactor].

Acceptance criteria:

- Every protected API accepts only valid unexpired role tokens; cross-role/cross-owner access is 403/404 as designed.
- Passwords, tokens, headers, and uploaded file contents never appear in responses or logs.
- Valid images upload; wrong MIME/signature/size files fail; current localStorage/custom-header paths are removed from P0 screens.

#### Archived Phase 3 — Canonical scheduling data and availability discovery

Tasks:

- Add schedule/leave schema validation and availabilitySlots model/indexes.
- Replace doctor.slots_booked with weekly schedule, breaks, leave, scheduleVersion, and materialized rolling slots.
- Add doctor discovery/public profile/slot endpoints with public projections, filters, pagination, and IANA timezone metadata.
- Write backfill/report script for legacy appointment data or document/reset synthetic data after backup.

Files touched:

- backend/models/doctorModel.js [refactor], availabilitySlotModel.js [new].
- backend/services/availabilityService.js and doctorService.js [new].
- backend/controllers/doctorController.js [refactor], backend/validators/doctor.js [new].
- backend/routes/v1/doctorRoutes.js [new], backend/scripts/backfillAvailability.js [new].
- backend/tests/integration/doctor-discovery-schedule.test.js [new].
- frontend/src/api/doctors.js, frontend/src/pages/Doctors.jsx, frontend/src/pages/Appointment.jsx [new/refactor].
- admin/src/pages/Doctor/Schedule.jsx and components/ScheduleEditor.jsx [new].

Acceptance criteria:

- Public doctor responses expose no password/email/internal slots; pagination/filtering is stable.
- Breaks, leave, inactive doctors, past slots, and off-grid times never return as bookable.
- Re-publishing a schedule does not overwrite held/booked slots; indexes exist and are verified in a test/inspection script.

#### Archived Phase 4 — Atomic booking, lifecycle, cancellation, and rescheduling

Tasks:

- Replace appointment flags with canonical statuses/history, ObjectId refs, timestamps, minor-unit money, and index strategy.
- Implement atomic hold creation, release-expired-holds job, cancellation rules, and reschedule transaction.
- Add idempotency-key middleware/service and audit writes for all lifecycle changes.
- Retire /api/user/book-appointment, cancel-appointment, and direct doctor/admin boolean cancellation routes after frontend cutover.

Files touched:

- backend/models/appointmentModel.js [refactor], idempotencyKeyModel.js and auditEventModel.js [new].
- backend/constants/appointment.js [new], backend/services/appointmentService.js, auditService.js [new].
- backend/controllers/appointmentController.js [new], backend/validators/appointment.js [new].
- backend/routes/v1/appointmentRoutes.js [new], backend/jobs/releaseExpiredHolds.js [new].
- backend/tests/unit/appointment-policy.test.js and integration/appointment-concurrency.test.js [new].
- frontend/src/api/appointments.js, components/AppointmentTimeline.jsx, pages/Appointment.jsx, MyAppointments.jsx [new/refactor].
- admin appointment pages and status components [refactor].

Acceptance criteria:

- A 25-100 request concurrent-booking test leaves exactly one held/confirmed appointment and one slot owner.
- Duplicate/replayed booking, cancel, and reschedule actions are idempotent or return safe 409 conflicts.
- No direct controller update may bypass lifecycle service; status timeline/audit displays correct actor/action/time.

#### Archived Phase 5 — Verified payments and in-app notifications

Tasks:

- Add payment model/service, safe Razorpay order creation, raw-body signed webhook route, capture/refund state, and webhook event idempotency.
- Validate appointment ownership, amount, currency, provider order, signature, and state before confirmation.
- Add notification model/outbox/service/API and UI notification center; generate events for hold, confirmation, cancellation, refund, reschedule, completion, and prescription.

Files touched:

- backend/config/razorpay.js [new], backend/models/paymentModel.js and notificationModel.js [new].
- backend/services/paymentService.js and notificationService.js [new].
- backend/controllers/paymentController.js and notificationController.js [new].
- backend/routes/v1/paymentRoutes.js and notificationRoutes.js [new].
- backend/tests/integration/payment-webhook.test.js and notification.test.js [new].
- frontend/src/api/notifications.js, components/NotificationBell.jsx, pages/Notifications.jsx, MyAppointments.jsx [new/refactor].

Acceptance criteria:

- A valid signed webhook confirms exactly once; invalid/duplicate/wrong-amount/wrong-owner events do not change appointment status.
- Payment order creation cannot be invoked for another patient’s appointment.
- Every lifecycle event produces one persisted, recipient-scoped in-app notification and a safe deep link.

#### Archived Phase 6 — Consultation, prescriptions, PDF, analytics, and audit views

Tasks:

- Add doctor-owned consultation completion/no-show action, structured prescription records, server-rendered PDF, and patient-authorized download.
- Add aggregation-based doctor/admin dashboards with date range and cancellation/no-show/refund/revenue metrics.
- Add admin audit log list/detail filters and safe metadata projection.

Files touched:

- backend/models/prescriptionModel.js [new].
- backend/services/prescriptionService.js and analyticsService.js [new].
- backend/controllers/prescriptionController.js and adminController.js [refactor].
- backend/routes/v1/prescriptionRoutes.js and adminRoutes.js [new].
- backend/tests/integration/prescription-pdf.test.js and analytics-rbac.test.js [new].
- admin/src/pages/Doctor/Consultation.jsx, Admin/AuditLog.jsx [new]; both dashboards/appointment pages [refactor].
- frontend/src/pages/MyAppointments.jsx [refactor for PDF link].

Acceptance criteria:

- Only the assigned doctor can author a consultation; only that patient/admin policy can view its final summary.
- PDF output has no unauthorized PII and fails cross-patient authorization tests.
- Dashboard totals are aggregation-backed, filterable, and reconcile with seeded payment/appointment states.

#### Archived Phase 7 — UX hardening and deployable demonstration

Tasks:

- Complete page-level loading/error/empty states, accessibility review, mobile responsive checks, confirmations for destructive lifecycle actions, and remove tutorial content/assets.
- Add seed fixtures for a realistic 5-minute demo and scripts to reset only synthetic demo data.
- Add deployment docs, threat model, CI workflow if repository hosting is available, and production smoke checklist.

Files touched:

- frontend/src/components/AsyncState.jsx, ProtectedRoute.jsx and affected pages [new/refactor].
- admin/src/components/AsyncState.jsx, RoleRoute.jsx and affected pages [new/refactor].
- backend/scripts/seed.js, backend/tests/fixtures/* [refactor/new].
- README.md, docs/threat-model.md, docs/api-contract.md [refactor/new].
- .github/workflows/ci.yml [new if GitHub is selected].

Acceptance criteria:

- Fresh clone plus documented commands can run every workspace, tests, and synthetic seed without manual hidden steps.
- CI is green on Linux; deployed smoke test covers health, RBAC, concurrent booking, Razorpay test webhook, notification, audit, and PDF.
- The 5-minute demo runs entirely on synthetic data with no browser/server console errors.

#### Archived Phase 8 — P1 enhancements after P0 sign-off

Tasks:

- Add durable SMTP email delivery/retry, refresh-token rotation/password reset only if deployment cookie/CORS architecture is approved.
- Add feature-flagged bounded AI helper with its schema, consent/disclaimer, redaction, failure mode, tests, and no action authority.
- Add Playwright critical-path E2E tests and optional CSV export/OpenAPI UI.

Files touched:

- backend/services/emailService.js, aiTriageService.js, jobs/notificationDelivery.js [new].
- backend/routes/v1/aiRoutes.js, validators/ai.js [new].
- frontend/admin feature-flagged AI components [new].
- e2e/* and docs/ai-boundaries.md [new].

Acceptance criteria:

- P0 tests stay green; disabled flags expose no AI/email behavior.
- AI never receives identifiers or controls booking/clinical/payment state, and all invalid/provider-down cases use deterministic fallback.

## 15. **Feature Priority & Effort Summary**

| Priority | Deliverable | Rough effort | Cut rule |
|---|---|---:|---|
| P0 | Foundation, validation, RBAC, config/security | 3-4 days | Never cut. |
| P0 | Schedule, atomic slots, lifecycle, idempotency | 5-7 days | Never cut; this is the project’s strongest technical signal. |
| P0 | Razorpay webhook/payment records and notifications | 3-4 days | Keep Razorpay sandbox; do not replace provider. |
| P0 | Patient/admin/doctor workflows, prescription/PDF, analytics | 5-7 days | Keep minimal PDF and metrics before visual polish. |
| P0 | Tests, seed, docs, deployment/CI | 4-5 days | Never cut; reduce feature breadth instead. |
| P1 | SMTP, refresh tokens/password reset, E2E | 3-5 days | Cut before weakening P0 test coverage. |
| P1 | Bounded AI helper | 2-3 days | Cut first if schedule is tight. |
| P2 | Microservices, Kafka, native mobile, insurance/telehealth | Indeterminate | Do not start for this project. |

Total P0 estimate: approximately 20-27 focused developer days, including verification and documentation. If time is limited, ship no-show/analytics visual sophistication later, but do not ship a booking demo that can double-book or trust client payment success.

## 16. **Overall Acceptance Criteria**

- [ ] All three workspaces have reproducible install/run/build commands and no committed secrets/dependency directories.
- [ ] Backend starts only with validated configuration and passes health/readiness checks.
- [ ] API returns standardized HTTP codes, safe errors, request IDs, masked structured logs, strict CORS, Helmet, and rate-limited auth.
- [ ] Patient/doctor/admin JWT claims, expiration, RBAC, ownership checks, and token invalidation behavior are tested.
- [ ] Availability comes from doctor schedules, breaks, leave, and timezone-aware server slots—not client hardcoding.
- [ ] The database, not the UI, guarantees exactly one active reservation per doctor/time under concurrency.
- [ ] Appointment state is explicit, auditable, policy-checked, idempotent, and free of contradictory boolean combinations.
- [ ] Payment amount/status/order/webhook signature are server-verified and duplicate events are harmless.
- [ ] In-app notification, appointment timeline, cancellation/reschedule, consultation/prescription/PDF, and role dashboards work on synthetic data.
- [ ] Patient, doctor, and admin cannot access data/actions outside their role/ownership.
- [ ] Unit, integration, concurrency, RBAC, validation, and critical UI flow tests pass; lint has zero findings and Linux production builds pass.
- [ ] README, environment examples, architecture, threat model, seed/reset, deployment runbook, and truthful limitations make the project easy to defend.

## 17. **Assumptions, Limitations & Potential Blockers**

| Risk/assumption | Mitigation |
|---|---|
| Existing .env values may have been exposed outside this ignored local folder. | Treat all current secrets as potentially compromised; rotate them before any public deployment. |
| Current directory is not recognized as a Git repository, so committed status/history cannot be audited. | Restore/initialize repository metadata before phase 0 and confirm ignore rules with git status. |
| Legacy slots are strings in doctor.slots_booked and legacy appointment slotTime is typed as Object. | Write a dry-run migration report; choose documented seed reset if parsing conflicts or data is merely tutorial data. |
| MongoDB transactions require replica-set support. | Use Atlas replica-set deployment and MongoMemoryReplSet in integration tests; fail deployment readiness if capability is absent. |
| Payment/refund behavior varies by Razorpay/account/currency configuration. | Use test mode, verify provider docs/config during phase 5, persist explicit provider statuses, and avoid promising automatic refunds until tested. |
| CORS/session behavior differs across Vercel/Render domains. | P0 uses short-lived bearer tokens; design cookie refresh only after domain/CSRF decision in P1. |
| Email can be delayed, blocked, or cost money. | In-app notification is mandatory and authoritative; SMTP remains a non-blocking P1 fallback. |
| Healthcare language can imply safety/compliance claims. | Keep demo copy factual: scheduling prototype, synthetic data, not diagnostic/medical advice/compliance certified. |
| AI can hallucinate or be prompt-injected. | Keep it P1, feature-flagged, structured, non-authoritative, rate-limited, and removable without affecting core flows. |
| Two separate React workspaces can drift. | Share API conventions/docs and duplicate only small UI utilities; do not prematurely create a monorepo/design-system migration. |

## 18. **Interview & Demo Narrative**

### Five-minute demo script

1. Start on the patient doctor directory. Filter by speciality and a date; point out that availability is generated on the server from the doctor’s working schedule, breaks, leave, and timezone rather than from browser time slots.
2. Open a doctor, choose a slot, and submit booking. Explain the API atomically changes one AvailabilitySlot from AVAILABLE to HELD and uses a unique doctor/start index. In a second browser/tab, attempt the same slot and show the safe “no longer available” conflict.
3. Complete the Razorpay test payment. Show the appointment becomes CONFIRMED only after a signed server-side webhook is verified. Open its timeline and in-app notification; explain idempotency prevents duplicate webhook/notification effects.
4. Use the doctor workspace to view only assigned appointments, mark the consultation complete, add a structured prescription, and show the patient’s authorized PDF download.
5. Use the admin workspace to show date-filtered revenue/cancellation/no-show analytics and the audit record that names the actor, action, request ID, and timestamp without exposing secrets or raw payment data.

### Five defendable technical talking points

1. Double-booking prevention: A slot is a first-class MongoDB document. A conditional update from AVAILABLE to HELD has one winner, a unique doctorId/startAt index is database defense in depth, and a transaction keeps slot, appointment, audit, notification, and idempotency state coherent.
2. State modeling: The old three booleans allowed impossible combinations. A single status enum plus a transition service makes permitted actors/preconditions visible, testable, and auditable; payment is modeled separately because payment state is not appointment state.
3. RBAC trade-off: I kept the current MERN architecture, but standardised JWT claims and a generic authenticate/authorize layer. Every resource query is scoped to role plus subject ownership; hiding a menu item is UX, not authorization.
4. Payment reliability: The browser starts checkout but never declares payment successful. The signed raw-body webhook, provider order/amount/currency verification, unique event IDs, and idempotent Payment records make replay and browser callback failure safe.
5. Deliberate scope: I prioritized correctness, observability, and tests over microservices or an unbounded AI feature. The AI helper is optional, schema-constrained, non-diagnostic, and cannot execute booking/clinical/payment decisions.



---

**Brand Rename Note (2026-12-25):** All user-visible branding was later renamed from **Prescripto** to **SlotCare**; historical text above is kept unchanged for reference. Internal identifiers, API routes, DB/collection names, env var names, Cloudinary folders, and deployment service names remain unchanged for compatibility.

**Follow-up Rename Note (2026-12-26):** Active user-visible branding is now exact **`slotCare`** and active technical identifiers are lowercase **`slotcare`**; historical entries above remain unchanged.
