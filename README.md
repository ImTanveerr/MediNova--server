# MediNova — PH Healthcare Management System

A hospital management system. Patients book a specialist's session and get a token (e.g. serial #4) instead of a fixed time slot, pay online or at the hospital, and receive digital prescriptions and invoices. They can also pay for lab tests, request health checkup plans and order medicine for delivery. Doctors run a live patient queue. Admins manage doctors, departments, schedules, the lab and pharmacy catalogs, payments and patients, and see reports.

The project has two apps that run side by side:

| App | Folder | Stack | Default URL |
| --- | --- | --- | --- |
| **Backend API** | `L2B6-Backend-PH-Healthcare-Management-System` (this repo) | Node.js, Express 5, TypeScript, Prisma 7, PostgreSQL | http://localhost:5000 |
| **Frontend** | `L2B6-Frontend-PH-Healthcare-Management-System` | Next.js 16 (App Router), React 19, TanStack Query/Form, Tailwind, shadcn/ui | http://localhost:3000 |

---

## Contents

1. [Features](#features)
2. [Architecture](#architecture)
3. [Prerequisites](#prerequisites)
4. [First-time setup](#first-time-setup)
5. [Environment variables](#environment-variables)
6. [Using the app for the first time](#using-the-app-for-the-first-time)
7. [Scripts](#scripts)
8. [Project structure](#project-structure)
9. [API overview](#api-overview)
10. [Background jobs](#background-jobs)
11. [Health checks, logs and outside services](#health-checks-logs-and-outside-services)
12. [Troubleshooting](#troubleshooting)

---

## Features

### Roles

| Role | What they can do |
| --- | --- |
| **Patient** | Register (email + OTP, or Google), book appointments, pay online (Stripe) or at the clinic, track their serial, view prescriptions and invoices, see prescribed diagnostic tests with prices and pay for them online, see lab results, keep health records and medical reports, review doctors, add family members and book for them, reschedule upcoming visits. |
| **Doctor** | Set weekly availability, see the live patient queue, write prescriptions (medicines with morning/noon/night dosing and before/after-meal timing, tests picked from the clinic's test catalog, advice, follow-up), read patients' health records and reports, reply to reviews. |
| **Admin** | Manage doctors, admins, specialties, schedules, appointments, patients, prescriptions and reviews. Manage the diagnostic test catalog (names, prices, preparation, normal ranges), see test orders and enter results. Handle NGO requests. Monitor payments: Stripe sync, record cash, refund, resend invoice. |
| **Super admin** | Top-level administrator with full access, including the audit log. One is created automatically on first start from `SUPER_ADMIN_EMAIL` / `SUPER_ADMIN_PASSWORD`. |
| **Receptionist** | Front desk: appointments, payments and cash (no refunds), patient look-up, waitlist, doctor leave, bed board and admissions. |
| **Nurse** | Bed board, admissions (admit, move beds) and patient look-up. |
| **Lab technician** | Lab orders: collect samples, upload reports, enter results. |
| **Pharmacist** | Medicine orders and the medicine catalog (removing a medicine stays with admins). |

Admins create staff accounts from **Admins management**; staff sign in with a temporary password and set their own. Staff use the admin dashboard but only see their own pages, and the API checks every route against the role (`src/app/utils/roles.ts`).

### Highlights

- **Serial-number booking.** Doctors publish weekly sessions, patients get a numbered token, and the expected time is estimated from the serial.
- **Payments.** Stripe Checkout, either pay-now or pay-later. Admins can record cash payments, sync with Stripe and issue refunds.
- **Live queue.** Each doctor has a public waiting-room screen with the serial being seen and who's next, updated live (Server-Sent Events). Patients see "now serving · 2 ahead of you" on today's appointments, and get an "almost your turn" alert in the app and, if texting is set up, by SMS or WhatsApp.
- **Diagnostic tests.** Admins keep a catalog of lab tests and scans with prices. Doctors search or browse it when prescribing. Patients see each test's price and the total, and pay through Stripe Checkout. A test's price is saved when it's prescribed. Paid tests can't be changed, and if the doctor edits unpaid tests, the total updates.
- **PDF documents.** Invoices (paid, unpaid or refunded stamp, amount in words) and prescriptions (dosing chart, allergy alert) are generated with PDFKit. They're stored on Cloudinary and opened in the browser through short-lived signed links.
- **Emails.** Welcome email with a temporary password for staff accounts, verification and password-reset codes, booking confirmation, cancellation, invoice, prescription and refund.
- **Notifications.** In-app notifications plus reminders, e.g. "your serial is coming up" and "your session starts soon".
- **Health records.** Patients keep their health profile and upload medical reports (PDF or image). Their doctors and admins can view them.
- **Dashboards and stats** for each role.
- **Reports.** Admin report for a date range: bookings, no-show rate, real waiting and consultation times, revenue by month and source, busiest weekdays and per-doctor figures, plus CSV exports of appointments and payments.
- **Health plans.** Admin-managed checkup bundles built from diagnostic tests. Patients request a plan; admins move the request through contacted → scheduled → completed (or cancelled). The plan price is saved on the request.
- **Family members.** A patient can add up to 10 family members and book visits for them. Prescriptions and their PDFs use the family member's name and details.
- **Rescheduling.** Patients can move an upcoming visit to another session of the same doctor, up to 2 times and no later than 1 hour before the expected time. The new serial and expected time are emailed.
- **Lab results.** Tests can define parameters with units and normal ranges. The lab enters values; patients see them with out-of-range values flagged.
- **Reviews.** Rating breakdown per doctor, and one public reply per review from the doctor.
- **NGO requests.** A public form for partnership and sponsored-care requests; admins track them with a status and note.
- **Doctor leave.** Doctors (or admins for them) block whole days. Those sessions stop taking bookings, booked patients are told and can move the visit for free, and anyone on the waitlist for those days is released.
- **Waitlist.** When a session is full, patients can wait for it (up to 5 at a time). When a serial frees up (a cancellation, a move or a released unpaid booking), the first person waiting is booked automatically as pay-later and told in the app and by text.
- **Follow-ups.** When a prescription sets a follow-up date, the patient sees it with a one-tap booking link, and gets a reminder two days before unless they've already booked.
- **Wards and admissions.** Admins set up wards and beds; the front desk and nurses admit patients, move them between beds and see a live bed board. The doctor in charge (or an admin) discharges the patient, which produces a discharge summary PDF.
- **Audit log.** Sensitive actions (refunds, cash, prescriptions, account and role changes, leave, admissions and more) are recorded with who did them and when. Only the super admin can read it.
- **Sign-in protection.** Five wrong passwords lock an account for 15 minutes (a password reset unlocks it). Better Auth's own sign-in routes are closed so every login goes through these checks.
- **Bangla.** People who choose Bangla on the site get their emails (`src/app/templates/bn/`), texts and in-app alerts in Bangla. The choice is saved on the account (`PATCH /users/me/language`). PDFs stay in English: PDFKit can't shape Bangla script correctly, and prescriptions and invoices are usually kept in English.
- **Medicine orders.** A pharmacy price list and cash-on-delivery orders. Prescription-only items need one of the patient's own prescriptions. Prices are saved on the order; admins move it through confirmed → out for delivery → delivered, or cancel with a reason.

---

## Architecture

```
 Browser ──► Next.js frontend (:3000) ──► Express API (:5000, /api/v1) ──► PostgreSQL (Prisma)
                  │                              │
                  │ /api/invoices/:id            ├──► Cloudinary   (photos, reports, PDFs)
                  │ /api/prescriptions/:id       ├──► Stripe       (checkout + webhook at /webhook)
                  │ /api/reports/:id             ├──► SMTP / Gmail (emails, EJS templates)
                  ▼                              └──► Google OAuth (via Better Auth)
       open a stored file via a
       signed, short-lived link
```

- **Auth.** [Better Auth](https://better-auth.com) handles email + password, the email OTP plugin and Google sign-in. It's mounted at `/api/auth`. The API also issues its own JWT access and refresh tokens, which the frontend stores in cookies. The frontend's `proxy.ts` checks the access token to protect routes.
- **Accounts created by an admin** (doctors and admins) start with `needPasswordChange = true`. They must verify their email and replace the temporary password on first sign-in.
- **Times** are handled in clinic time (`Asia/Dhaka`).

---

## Prerequisites

| Tool | Version | Notes |
| --- | --- | --- |
| Node.js | 20 or newer | Developed on Node 26. |
| pnpm | 10.x | `npm i -g pnpm`. Both apps use `pnpm-lock.yaml`. |
| PostgreSQL | 14 or newer | Local Postgres, Docker, or a hosted database such as Prisma Postgres, Neon or Supabase. |
| Bun | latest | **Frontend production build only.** `pnpm build` / `pnpm start` run Next through Bun. Not needed for `pnpm dev`. |
| Stripe CLI | latest | To receive payment webhooks locally. |

You also need accounts or keys for:

- **Cloudinary.** For file storage. See the [PDF note](#pdfs-or-reports-open-with-a-401-error).
- **An SMTP mailbox.** For Gmail, turn on 2-step verification and create an **App password**.
- **Stripe.** Test-mode keys are fine.
- **Google Cloud OAuth client.** Only needed for "Sign in with Google".

---

## First-time setup

Put both repos in the same parent folder:

```
SWE lab/
├── L2B6-Backend-PH-Healthcare-Management-System/
└── L2B6-Frontend-PH-Healthcare-Management-System/
```

### 1. Backend

```bash
cd L2B6-Backend-PH-Healthcare-Management-System
pnpm install

# Create your env file, then fill in every value (see "Environment variables" below)
cp .env.example .env
```

Create the database tables and the Prisma client:

```bash
npx prisma migrate deploy   # applies every migration in prisma/migrations
npx prisma generate         # generates the client into src/generated/prisma
```

Start the API:

```bash
pnpm dev
```

On start-up the server creates the **super admin** from `SUPER_ADMIN_EMAIL` and `SUPER_ADMIN_PASSWORD` if it doesn't exist yet. You should see `Server is running on http://localhost:5000`.

> **Tip:** use `npx prisma studio` to browse the database.
> When you change files in `prisma/schema`, create a migration with `pnpm migrate --name <what-changed>`.

### 2. Stripe webhooks (for online payments)

In a second terminal:

```bash
stripe login
pnpm stripe:webhook          # = stripe listen --forward-to localhost:5000/webhook
```

The CLI prints a signing secret (`whsec_...`). Put it in `STRIPE_WEBHOOK_SECRET` in the backend `.env` and restart the backend. Keep this terminal open while testing payments.

### 3. Frontend

```bash
cd ../L2B6-Frontend-PH-Healthcare-Management-System
pnpm install
```

Create `.env.local`:

```env
# Backend API base, including /api/v1
NEXT_PUBLIC_API_BASE_URL=http://localhost:5000/api/v1

# Public key for checking login tokens: the ACCESS_TOKEN_PUBLIC_KEY line printed by
# `pnpm keys:access` in the backend (one line, in double quotes)
ACCESS_TOKEN_PUBLIC_KEY="-----BEGIN PUBLIC KEY-----\n...\n-----END PUBLIC KEY-----"
```

Start it:

```bash
pnpm dev
```

Open http://localhost:3000.

---

## Environment variables

### Backend `.env`

The server refuses to start if any **required** variable is missing.

| Variable | Required | Example / description |
| --- | :---: | --- |
| `NODE_ENV` | ✔ | `development` |
| `PORT` | ✔ | `5000` |
| `LOG_LEVEL` |  | `debug`, `info`, `warn` or `error`. Default: `debug` in development, `info` in production |
| `DATABASE_URL` | ✔ | `postgresql://user:password@localhost:5432/medinova` (add `?sslmode=require` for hosted databases) |
| `BETTER_AUTH_SECRET` | ✔ | Long random string, e.g. `openssl rand -base64 32` |
| `BETTER_AUTH_URL` | ✔ | `http://localhost:5000` (the backend's own URL) |
| `FRONTEND_URL` | ✔ | `http://localhost:3000`. Used for CORS, email links and redirects. |
| `ACCESS_TOKEN_PRIVATE_KEY` | ✔ | Private key (ES256) that signs access tokens, on one line in double quotes. Create it with `pnpm keys:access`, which also prints the public key for the frontend's `ACCESS_TOKEN_PUBLIC_KEY`. |
| `REFRESH_TOKEN_SECRET` | ✔ | A different long random string |
| `ACCESS_TOKEN_EXPIRES_IN` | ✔ | `1d` |
| `REFRESH_TOKEN_EXPIRES_IN` | ✔ | `7d` |
| `BETTER_AUTH_SESSION_TOKEN_EXPIRES_IN` | ✔ | `1d` |
| `BETTER_AUTH_SESSION_TOKEN_UPDATE_AGE` | ✔ | `1d` |
| `EMAIL_SENDER_SMTP_HOST` | ✔ | `smtp.gmail.com` |
| `EMAIL_SENDER_SMTP_PORT` | ✔ | `465` (SSL) |
| `EMAIL_SENDER_SMTP_USER` | ✔ | The mailbox address |
| `EMAIL_SENDER_SMTP_PASS` | ✔ | Gmail **App password**, not your normal password |
| `EMAIL_SENDER_SMTP_FROM` | ✔ | Sender shown to users, e.g. `MediNova <you@gmail.com>` |
| `GOOGLE_CLIENT_ID` | ✔ | From Google Cloud Console → Credentials → OAuth client |
| `GOOGLE_CLIENT_SECRET` | ✔ | 〃 |
| `GOOGLE_CALLBACK_URL` | ✔ | `http://localhost:5000/api/auth/callback/google`. Also add it as an authorised redirect URI in Google Cloud. |
| `CLOUDINARY_CLOUD_NAME` | ✔ | From the Cloudinary dashboard |
| `CLOUDINARY_API_KEY` | ✔ | 〃 |
| `CLOUDINARY_API_SECRET` | ✔ | 〃 |
| `STRIPE_SECRET_KEY` | ✔ | `sk_test_...` |
| `STRIPE_WEBHOOK_SECRET` | ✔ | `whsec_...` from `stripe listen` (local) or the Stripe dashboard (deployed) |
| `SUPER_ADMIN_EMAIL` | ✔ | Email of the super admin created on first start |
| `SUPER_ADMIN_PASSWORD` | ✔ | Their password. Use a strong one. |
| `CLINIC_NAME` |  | Name on PDFs and emails. Default `MediNova`. |
| `CLINIC_EMAIL` |  | Contact email on PDFs and emails. Default `support@medinova.app`. |
| `CLINIC_PHONE` |  | Printed on PDFs when set |
| `CLINIC_ADDRESS` |  | Printed on PDFs when set |
| `CLINIC_WEBSITE` |  | Printed on PDFs. Defaults to `FRONTEND_URL`'s host, and is hidden for `localhost`. |
| `SMS_PROVIDER` |  | Text messages for reminders and queue alerts: `off` (default), `log` (print them to the console instead of sending) or `twilio` |
| `SMS_CHANNEL` |  | `sms` (default) or `whatsapp` |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM` |  | Needed for `SMS_PROVIDER=twilio`. `TWILIO_FROM` is the sending number in `+E.164` form (for WhatsApp, the WhatsApp-enabled sender, without `whatsapp:`). WhatsApp messages outside a 24-hour customer window need Twilio-approved templates. |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` |  | Free browser push notifications. Generate a pair once with `npx web-push generate-vapid-keys`; without them push is off. `VAPID_SUBJECT` (optional) is a `mailto:` contact, defaulting to the address in `SMTP_FROM` |

### Frontend `.env.local`

| Variable | Description |
| --- | --- |
| `NEXT_PUBLIC_API_BASE_URL` | Backend base URL **including `/api/v1`**, e.g. `http://localhost:5000/api/v1` |
| `ACCESS_TOKEN_PUBLIC_KEY` | The public key printed by the backend's `pnpm keys:access`. Used to check the login cookie for route protection; it can't create tokens. |

> Never commit real `.env` or `.env.local` files. Keep only placeholder values in `.env.example`.

---

## Using the app for the first time

1. **Sign in as the super admin** at http://localhost:3000/login with `SUPER_ADMIN_EMAIL` and `SUPER_ADMIN_PASSWORD`.
2. **Add specialties:** Admin dashboard → Specialties (e.g. Cardiology, Medicine).
3. **Create a doctor:** Admin dashboard → Doctors → Create.
   - The doctor receives a **welcome email** with their temporary password and a verification code.
   - The doctor then:
     1. Verifies their email.
     2. Signs in with the temporary password.
     3. Sets their own password.
   - Admins are created the same way under Admins management.
4. **The doctor sets weekly availability:** Doctor dashboard → My schedules (days, session times, number of patients).
5. **Register a patient** at `/register` (or sign in with Google). Confirm the email with the 6-digit code.
6. **Book:** Patient dashboard → Book appointment. Choose a doctor and session, then pay now (Stripe test card `4242 4242 4242 4242`, any future date and CVC) or pay later.
7. **Add diagnostic tests:** Admin dashboard → Diagnostic Tests → Add test (name, price, preparation).
8. **Consult:** the doctor opens Patient queue, calls the next serial and writes a prescription, picking tests from the catalog. The patient gets it by email and under My prescriptions. The tests and their total appear under **Diagnostic Tests**, where the patient can pay with Stripe (test card `4242 4242 4242 4242`).

---

## Scripts

### Backend

| Command | What it does |
| --- | --- |
| `pnpm dev` | Start the API with auto-reload (`tsx watch`) |
| `pnpm build` | Type-check and compile to `dist/` |
| `pnpm start` | Run the compiled build (`node dist/server.js`) |
| `pnpm lint` | ESLint |
| `pnpm typecheck` | Type-check without building |
| `pnpm test` | Unit tests (Vitest): booking and queue rules, "only your own records" access checks, payment and refund rules, and upload checks. They use fake database/Stripe/Cloudinary and placeholder settings (`src/test/setup.ts`), never your `.env`. It also checks the form rules against `contracts/validation-rules.json` (see below). |
| `pnpm test:integration` | Integration tests on a real PostgreSQL: many patients booking the last serials at once, the waitlist when two serials free up together, two staff claiming one bed, a payment confirmed twice at once, and double-click protection. Each run starts its own throwaway database in a temporary folder (no Docker or separate PostgreSQL install needed), applies the migrations and deletes it afterwards. Your `.env` and real database are never used. |
| `pnpm migrate` | `prisma migrate dev`: create and apply a migration after schema changes (development) |
| `npx prisma migrate deploy` | Apply existing migrations (first setup, CI, production) |
| `pnpm generate` | Regenerate the Prisma client |
| `pnpm keys:access` | Create a new key pair for login tokens (prints the backend and frontend `.env` lines) |
| `pnpm studio` | Open Prisma Studio |
| `pnpm stripe:webhook` | Forward Stripe webhooks to the local API |

### Frontend

| Command | What it does |
| --- | --- |
| `pnpm dev` | Next.js dev server (Turbopack) |
| `pnpm dev:webpack` | Dev server with webpack instead |
| `pnpm build` | Production build (needs **Bun**) |
| `pnpm start` | Serve the production build (needs **Bun**) |
| `pnpm lint` | ESLint |
| `pnpm typecheck` | Type-check |
| `pnpm test` | Unit tests (Vitest), including a Bangla-completeness check |
| `pnpm test:e2e` | Browser tests (Playwright); needs both dev servers running |

**Uploads:** every uploaded file (profile photos, specialty icons, medical and lab reports) is checked by its actual contents, not its name: only real JPG, PNG, WebP (and PDF for reports) are accepted, PDFs that run scripts or carry attachments are refused, and the size limit is checked before anything is sent to Cloudinary (`src/app/config/multer.config.ts`, `fileType.ts`).

**CI:** both repos run `.github/workflows/ci.yml` on every push and pull request: install, type-check, lint, unit tests, build.

---

## Project structure

### Backend

```
prisma/
  schema/                 # Prisma schema, one file per area (auth, doctor, appointment, ...)
  migrations/             # SQL migrations, applied in order
src/
  server.ts               # Boot: seed super admin, start HTTP server and jobs; graceful shutdown
  app.ts                  # Express app: request ids, health checks, CORS, Better Auth, Stripe webhook, routes
  app/
    config/               # env loading, Cloudinary, Multer, Stripe
    jobs/                 # scheduled background jobs, each behind a database lock
    lib/                  # Better Auth setup (auth.ts), Prisma client, logger, super-admin seed
    middleware/           # checkAuth, optionalAuth, validateRequest, rate limits, error handler
      upload/             # file-upload handlers (profile photo, patient files, lab reports)
    modules/<feature>/    # one folder per feature: route → controller → service
                          # (+ validation, interface, constant, utils when needed)
                          # Big services are split by job, e.g. diagnostic.catalog / .checkout /
                          # .orders; the original <module>.service.ts gathers them into one object,
                          # so callers keep importing it. Tests sit next to the code (*.test.ts).
    integrations/         # outside services: email, SMS, web push, PDF generation
    errors/               # AppError + Prisma/Zod error mapping, upload cleanup on error
    interfaces/           # shared TypeScript types (request user, query, errors)
    shared/               # catchAsync, sendResponse
    routes/               # mounts every module router under /api/v1, plus /health
    templates/            # EJS email / PDF templates
    utils/                # small helpers: QueryBuilder, clinic time, JWT, cookies, serials, retries/timeouts
  generated/prisma/       # generated Prisma client (don't edit)
```

Modules: `auth`, `user`, `admin`, `doctor`, `patient`, `specialty`, `availability`, `appointment`, `queue`, `prescription`, `diagnostic`, `healthPlan`, `medicine`, `payment`, `review`, `notification`, `push`, `report`, `stats`, `family`, `ngo`.

Integration tests and their setup live in `src/test/integration/`; `contracts/` holds the form rules shared with the website; `.github/` holds the CI workflow and the Dependabot settings.

Other docs live in `docs/`: the Postman collection (`docs/postman-collection.json`) and the original task brief (`docs/tasks/`).

### Frontend

```
src/
├── app/                         Routes (Next.js App Router)
│   ├── (commonLayout)/          Public site: home, find a doctor, doctor profile, diagnostics,
│   │                            health plans, medicine, NGOs, and the sign-in pages
│   ├── (dashboardLayout)/
│   │   ├── admin/dashboard/     Admin pages (doctors, patients, appointments, payments, reports, …)
│   │   ├── doctor/dashboard/    Doctor pages (patient queue, schedule, prescriptions, …)
│   │   ├── dashboard/           Patient pages (appointments, health records, orders, …)
│   │   └── (commonProtectedLayout)/  My profile, change password (all roles)
│   ├── queue/[doctorId]/        Public waiting-room screen
│   ├── _actions/                Server actions used by forms
│   └── api/                     Small route handlers that open stored PDFs
├── components/
│   ├── layout/                  Site chrome: BrandLogo, public/ (navbar, footer), dashboard/ (sidebar, navbar)
│   ├── modules/                 Screens and sections, one folder per feature:
│   │   ├── Home/                Homepage sections (hero, departments, specialists, FAQ, …)
│   │   ├── Diagnostics/         Public diagnostics page and test catalog
│   │   ├── Admin/ Doctor/ Patient/   Screens used by only one role
│   │   └── Appointments/ Prescriptions/ Reviews/ Queue/ Medicine/ HealthPlans/
│   │       Consultation/ Availability/ Profile/ Auth/ Dashboard/   Shared feature screens
│   ├── shared/                  Reusable pieces: DataTable, PageHeader, NotificationBell, ThemeToggle, …
│   └── ui/                      shadcn/ui primitives (don't edit by hand)
├── services/                    One file per backend area; functions that call the API
├── lib/
│   ├── auth/                    Session cookies, tokens, JWT check, current user, role routes
│   ├── http/                    Axios client, server-side fetch helpers, error messages
│   └── …                        theme.ts (shared styles), brand.ts, navItems.ts, formatting, clinic time
├── i18n/                        English / Bangla texts (messages/) and the language switch
├── styles/theme.css             Every colour, light and dark (the only place to change colours)
├── validations/                 Zod schemas for forms
├── hooks/  providers/  types/
└── proxy.ts                     Route protection and role-based redirects
```

---

## API overview

All endpoints are under `http://localhost:5000/api/v1`. A Postman collection is included: `docs/postman-collection.json`.

| Prefix | Purpose |
| --- | --- |
| `/auth` | Register, login, logout, refresh token, verify email, forgot/reset/change password, Google login |
| `/users` | Create doctor, admin or staff account; update own profile; save language (`PATCH /users/me/language`) |
| `/admins` | Admin accounts |
| `/doctors` | Doctor directory and management |
| `/patients` | Patient profile, health data, medical reports, admin patient management |
| `/specialties` | Specialties |
| `/availability` | Doctors' weekly sessions |
| `/appointments` | Booking, queue, status changes, cancellation, marking a called patient absent (`PATCH /appointments/:id/no-show`), rescheduling (`PATCH /appointments/:id/reschedule`) |
| `/prescriptions` | Create, edit, list and open prescription PDFs; the patient's upcoming follow-ups (`/prescriptions/my-follow-ups`) |
| `/queue` | Public live queue of a doctor for today (`GET /queue/:doctorId`) and its Server-Sent Events stream (`/queue/:doctorId/stream`). Serial numbers only. |
| `/push` | Browser push: the public VAPID key (`GET /push/public-key`) and turning push on or off for the logged-in user's browser (`POST /push/subscribe`, `POST /push/unsubscribe`) |
| `/diagnostics` | Test catalog (admin CRUD; doctors and patients read), patients' tests and Stripe checkout, admin test orders and results (`PUT /diagnostics/ordered-tests/:testId/results`) |
| `/payments` | Checkout, invoices, admin payment actions |
| `/reports` | Admin report (`GET /reports?from&to`) and CSV exports (`/reports/export/appointments`, `/reports/export/payments`) |
| `/health-plans` | Public list of active plans; patients' requests (`POST /:id/request`, `GET /my-requests`, cancel); admin plan CRUD and request handling |
| `/medicines` | Public price list; patients' orders (`POST /orders`, `GET /my-orders`, cancel); admin catalog CRUD and order handling |
| `/reviews` | Doctor reviews, rating breakdown, doctor replies (`PUT /reviews/:id/reply`) |
| `/family` | The patient's family members (list, add, edit, remove) |
| `/ngo` | Public request form (`POST /ngo/inquiries`); admin list and status updates |
| `/notifications` | In-app notifications |
| `/leaves` | Doctor leave: the doctor's own (`/leaves/my`), front-desk list and affected visits (`/leaves/conflicts`), admin add/remove |
| `/waitlist` | Join a full session (`POST /waitlist`), the patient's entries (`/waitlist/my`), front-desk list |
| `/wards` | Wards and beds (`/wards/board` for the live bed board) |
| `/admissions` | Admit, move bed, discharge, the patient's stays (`/admissions/my`), the doctor's inpatients (`/admissions/my-inpatients`), discharge summary link |
| `/audit-logs` | The audit log (super admin only) |
| `/stats` | Dashboard statistics |

Other endpoints:

- `POST /webhook`: Stripe webhook (raw body).
- `/api/auth/*`: Better Auth's own endpoints, including the Google OAuth callback.

---

## Background jobs

These run inside the API process (node-cron, `src/app/jobs/`). Each run first takes a database lock, so if more than one copy of the server runs, only one does each job and the others skip that run. A run never overlaps with itself, is abandoned after 10 minutes, and the lock is released automatically if the server stops mid-run.

| Schedule | Job |
| --- | --- |
| Every 25 min | Cancel unpaid appointments: pay-now checkouts abandoned for 30+ minutes, and any unpaid appointment whose time has passed |
| Every 5 min | Send serial reminders to patients (in the app, by browser push when VAPID keys are set, and by text when `SMS_PROVIDER` is set) and "session starts soon" reminders to doctors |
| Daily 03:30 | Delete read notifications older than 90 days |
| Every 15 min | Close waitlist entries whose session has started |
| Daily 09:00 | Follow-up reminders, two days before the follow-up date |
| Daily 03:45 | Delete double-click protection keys older than a day |

## Health checks, logs and outside services

**Health checks** (no login, no rate limit, never cached):

| Endpoint | Meaning |
| --- | --- |
| `GET /health` | The server is up. Use for liveness checks |
| `GET /health/ready` | The database also answers within 3 seconds; `503` if not. Use for uptime monitors and readiness checks |

**Logs:** every request gets an id, returned in the `X-Request-Id` header (a caller's own valid id is kept). Every log line written while handling it carries that id and, after login, the user's id. One line is written per request (method, path, status, time), never bodies or query values. In production each line is a JSON object; in development it's a short readable line. Passwords, tokens, cookies, codes and card data are always replaced with `[redacted]`, and email addresses and phone numbers are masked. For unexpected server errors the API response includes the `requestId`, so a user's report can be matched to the log.

**Outside services:** calls have time limits and only retry when repeating is safe, so one slow service can't hang a request:

| Service | Time limit | Retries |
| --- | --- | --- |
| Stripe | 20 s | 2, with Stripe's idempotency keys (a payment or refund is never made twice) |
| Cloudinary | 60 s | 2 on connection errors, time-outs and server errors (each upload has a fixed id, so a retry overwrites) |
| Email (SMTP) | 10 s to connect, 30 s idle | 2, only if the mail server couldn't be reached (nothing was sent) |
| SMS (Twilio) | 10 s | 2, only on connection errors or "too many requests" |
| Browser push | 10 s | none (best effort) |

**Double-click protection:** booking, starting a card payment, recording cash, paying for lab tests, placing a medicine order and requesting a health plan accept an `Idempotency-Key` header (16-100 letters, digits, `-` or `_`). The website sends one per submission. The first request does the work; a repeat with the same key gets the first answer back (with `Idempotent-Replayed: true`) instead of doing it again, and a repeat that arrives while the first is still running gets `409`. Reusing a key for a different request gets `422`. Only successful answers are kept, so after an error the same key can be tried again. Requests without the header work as before.

**Form rules shared with the website:** `contracts/validation-rules.json` lists sample values each form must accept or refuse (passwords, names, phone numbers, addresses). The website keeps an identical copy. Each project's tests check its own rules against it, and when both projects sit side by side the tests also check that the two copies match. To change a rule, change it on both sides and update the file in both.

**Shutdown:** on `SIGTERM`/`SIGINT` the server stops the jobs, stops taking requests, lets running requests finish (up to 10 s), closes the database connections and exits.

---

## Troubleshooting

**`Environment variable X is required but not set`**
A backend `.env` value is missing. Compare it with the [table above](#backend-env).

**Signed in but immediately sent back to `/login`, or the dashboard shows nothing**
The frontend's `ACCESS_TOKEN_PUBLIC_KEY` isn't the pair of the backend's `ACCESS_TOKEN_PRIVATE_KEY`. Run `pnpm keys:access` in the backend, paste both lines, and restart both.

**No emails arrive**
- For Gmail, use an **App password** and port `465`.
- Check the backend console for `Email Sending Error`.
- Look in the spam folder.

**Verification code expired**
Codes last 10 minutes. Sign in again (or use Forgot password) to get a new one.

**Payment succeeded but the appointment still shows unpaid**
The Stripe webhook isn't reaching the API. Check that `pnpm stripe:webhook` is running and that `STRIPE_WEBHOOK_SECRET` matches the secret it printed. An admin can also use **Sync with Stripe** on the payment.

**PDFs or reports open with a 401 error**
New Cloudinary accounts block PDF delivery by default. The app works around this by opening PDFs through signed links (`/api/invoices/...`, `/api/prescriptions/...`, `/api/reports/...`), so always open them through the app. To allow plain PDF links too, enable *Settings → Security → Allow delivery of PDF and ZIP files* in Cloudinary.

**Prisma: `The table ... does not exist` or client errors after pulling changes**
Run `npx prisma migrate deploy` and then `npx prisma generate`, then restart the backend.

**Port already in use**
Change `PORT` in the backend (and update `BETTER_AUTH_URL`, `GOOGLE_CALLBACK_URL` and the frontend's `NEXT_PUBLIC_API_BASE_URL` to match), or stop the other process.
