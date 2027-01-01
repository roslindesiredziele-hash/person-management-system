# Person Management System

A learning-focused full-stack application for managing people and their pets. This README describes the branch containing it; features from open stacked pull requests are not part of `master` until those pull requests are merged.

**Stack:** TypeScript, Node.js, Express 5, better-sqlite3, Angular 22, Vitest and Supertest.

## Features

### Backend
- REST API for people and pets.
- Account-scoped people and pet records with per-record ownership.
- One-time administrator bootstrap and audited administrator ownership transfers.
- Password hashing with Node.js scrypt and breached-password screening using the Pwned Passwords k-anonymity range API.
- HttpOnly, SameSite session cookies with double-submit CSRF protection.
- Token-version revocation on logout and MFA security changes.
- Optional TOTP multi-factor authentication with hashed one-time recovery codes and replay-protected time-step counters.
- Persistent SQLite-backed authentication and MFA rate limiting.
- Security audit events for authentication and record mutations.
- Ownership-scoped CSV exports with spreadsheet-formula neutralization.
- Shared input validation and safe query parsing.
- Per-pet household access with owner/editor/viewer roles, owner-managed grants and revocation, and read/write authorization across pet and care APIs.
- Structured medication courses and dose records with validated dates, duplicate-dose conflict handling, and audited create/update/delete operations.
- Private pet document storage for PDF, PNG and JPEG files, with bounded multipart uploads, MIME/signature checks, opaque storage keys, authenticated downloads and authorized deletion.
- Filtering, sorting and pagination for people and pets.
- SQLite foreign-key enforcement and cascading pet deletion when a person is deleted.
- Transactional migration of the legacy animals table into pets.
- JSON error handling and a health endpoint.

### Angular frontend
- Standalone Angular application with People, Pets and Login views.
- Private, authenticated people and pets views.
- Account-scoped add, edit and delete controls.
- People search, age filters, pet filters, sorting and pagination.
- Pet search, species and owner filters, sorting and pagination.
- Pet profile pages with birth-date estimates, sex, neuter status, microchip, colour and lifecycle status.
- Per-pet health/care history and dated weight measurements.
- Care dashboard with overdue and due-within-90-days views; completing a recurring item creates the next due record exactly once.
- Email verification and owner-configured reminders through a retryable webhook outbox.
- Expiring, revocable read-only pet summaries; share tokens are stored only as hashes.
- Authenticated JSON account export and password-confirmed account deletion.
- Private iCalendar subscriptions for upcoming care due dates, with expiring and revocable feed tokens.
- Login/registration form and sign-in/sign-out navigation.
- HTTP interceptor that sends cookies and CSRF proof for state-changing API requests.
- MFA challenge step during sign-in.
- Responsive layout with authenticated-session navigation.

The frontend currently performs list filtering, sorting and pagination locally after loading the authenticated user's records. The backend independently supports server-side filtering and pagination for API clients.

## Requirements

- Node.js 22.22.3 or newer on the Node 22 line, or a supported newer Node release accepted by the Angular toolchain.
- npm 11.19.1 for the frontend lockfile.
- A C++ build toolchain may be needed if a compatible prebuilt better-sqlite3 binary is unavailable for the local platform.

## Installation

Install backend dependencies from the repository root:

~~~bash
npm ci
~~~

Install frontend dependencies:

~~~bash
cd frontend
npm install --global npm@11.19.1
npm ci
cd ..
~~~

Both lockfiles are committed. Prefer npm ci for reproducible installs.

## Run locally

Start the backend from the repository root:

~~~bash
npm run dev
~~~

The API listens on http://localhost:2001 by default.

In a second terminal, start Angular:

~~~bash
cd frontend
npm run dev
~~~

The frontend development server listens on http://localhost:4200 and proxies /api requests to the backend at http://localhost:2001.

For a production frontend bundle:

~~~bash
cd frontend
npm run build
~~~

The Angular browser build is written to frontend/dist/frontend/browser. The backend TypeScript build writes to dist/; run it from the repository root with npm run build.

## Configuration

| Variable | Default | Description |
| --- | --- | --- |
| PORT | 2001 | Express listening port |
| HOST | 127.0.0.1 outside production; 0.0.0.0 in production | Network interface to bind; set explicitly when deploying behind a container or reverse proxy |
| DATABASE_PATH | ./data/app.sqlite3 | SQLite database file path; tests use an in-memory database |
| PRIVATE_DOCUMENTS_DIR | ./data/private-documents | Private document storage directory; keep it outside every static web root and protect it with filesystem permissions |
| JWT_SECRET | Random per-process development secret | Required in production; configured secrets must contain at least 32 bytes |
| JWT_TTL_SECONDS | 28800 | Token lifetime in seconds; valid range is 1–86400 |
| ALLOW_REGISTRATION | Enabled outside production; disabled by default in production | Set to true to explicitly enable public registration in production |
| AUTH_RATE_LIMIT | 30 | Maximum login/registration attempts per IP per 15-minute window; valid range is 1–1000 |
| MFA_ENCRYPTION_KEY | None | Required to enable TOTP; generate a 32-byte hex key with `openssl rand -hex 32` |
| APP_ORIGIN | Derived from request host | Exact frontend origin for same-origin checks |
| APP_PUBLIC_URL | APP_ORIGIN | Public origin used to construct email verification links |
| EMAIL_WEBHOOK_URL | Unset | Optional HTTPS endpoint implementing the documented email webhook contract; worker is disabled if unset |
| EMAIL_WEBHOOK_TOKEN | Unset | Bearer token for the email webhook; never commit it |
| EMAIL_FROM | no-reply@example.invalid | Sender address included in webhook payloads |

Generate cryptographically random JWT and MFA encryption keys for deployments and provide them through the environment. Do not commit secrets or the local database. The development JWT secret is generated randomly at process startup, so development sessions become invalid after a server restart.

### One-time administrator bootstrap

Run this after installing dependencies and configuring `DATABASE_PATH`. The command promotes an existing account only if the supplied password matches that account, or creates the administrator when the database has no matching user. It assigns all historical people and pets whose `created_by` is NULL to this initial administrator. Pet `owner_id` relationships are preserved.

~~~bash
# Read the password without echoing it or putting it in shell history.
read -r -p "Administrator username: " BOOTSTRAP_ADMIN_USERNAME
read -r -s -p "Administrator password: " BOOTSTRAP_ADMIN_PASSWORD; echo
export BOOTSTRAP_ADMIN_USERNAME BOOTSTRAP_ADMIN_PASSWORD
npm run bootstrap-admin
unset BOOTSTRAP_ADMIN_USERNAME BOOTSTRAP_ADMIN_PASSWORD
~~~

On Windows PowerShell, use a hidden password prompt and point `DATABASE_PATH` at a test copy first:

~~~powershell
Copy-Item .\data\app.sqlite3 .\data\app.security-test.sqlite3
$env:DATABASE_PATH = (Resolve-Path .\data\app.security-test.sqlite3).Path
$env:BOOTSTRAP_ADMIN_USERNAME = Read-Host "Administrator username"
$securePassword = Read-Host "Administrator password" -AsSecureString
$pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($securePassword)
try {
    $env:BOOTSTRAP_ADMIN_PASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer)
    npm run bootstrap-admin
}
finally {
    $env:BOOTSTRAP_ADMIN_PASSWORD = $null
    $env:BOOTSTRAP_ADMIN_USERNAME = $null
    $env:DATABASE_PATH = $null
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer)
}
~~~

After checking the test copy, back up the real database and repeat with `DATABASE_PATH` set to the real database file.

The bootstrap is one-time: it refuses to run when an administrator already exists. Remove the bootstrap environment variables immediately after use. Public registration is disabled by default in production; keep it disabled unless there is a deliberate account-provisioning process.

## API reference

All routes are prefixed with `/api`. People endpoints are account-scoped. Pet records are visible to their owner, active household editors/viewers, and administrators; editors can modify care data while viewers are read-only. Only the pet owner (or an administrator) can grant/revoke household membership, delete a pet, or transfer ownership. Browser sessions use an HttpOnly cookie; unsafe cookie-authenticated requests must also send the matching `X-CSRF-Token` header from the readable CSRF cookie. Tokens are not returned to browser JavaScript.

| Method | Endpoint | Access | Description |
| --- | --- | --- | --- |
| GET | /health | Public | Health check |
| POST | /auth/register | Public, rate-limited | Register when enabled; production is opt-in |
| POST | /auth/login | Public, rate-limited | Authenticate or begin an MFA challenge |
| POST | /auth/mfa/verify | Public, rate-limited | Complete an MFA login challenge with TOTP or a recovery code |
| GET | /auth/me | Authenticated | Return the current account |
| POST | /auth/logout | Authenticated + CSRF | Revoke all current account sessions and clear cookies |
| POST | /auth/mfa/setup | Authenticated + CSRF | Generate a pending TOTP secret and otpauth URI |
| POST | /auth/mfa/enable | Authenticated + CSRF | Verify TOTP, enable MFA and return one-time recovery codes |
| POST | /auth/mfa/disable | Authenticated + CSRF | Disable MFA after TOTP verification |
| GET | /auth/audit?limit=100 | Administrator | Read recent security audit events (limit 1–200) |
| GET | /account/export | Authenticated | Download the caller's account data as JSON |
| DELETE | /account | Authenticated + CSRF + current password | Permanently delete the caller's account and owned data |
| GET | /settings/notifications | Authenticated | Read email reminder preferences |
| PUT | /settings/notifications | Authenticated + CSRF | Update email, timezone and reminder days; a new address must be verified |
| GET | /notifications/verify?token=... | Public, rate-limited | Display an explicit email verification confirmation form |
| POST | /notifications/verify | Public, rate-limited | Confirm the email verification token |
| GET | /pets/:id/household | Authenticated household member | Read the pet owner, active household members and the caller's role |
| POST | /pets/:id/household | Pet owner + CSRF | Grant or restore editor/viewer access by username |
| DELETE | /pets/:id/household/:memberId | Pet owner + CSRF | Revoke a household member's access |
| GET | /pets/:id/medication-courses | Authenticated household member | List structured medication courses |
| POST | /pets/:id/medication-courses | Owner/editor + CSRF | Create a medication course |
| PUT | /pets/:id/medication-courses/:courseId | Owner/editor + CSRF | Update a medication course |
| DELETE | /pets/:id/medication-courses/:courseId | Owner/editor + CSRF | Delete a course and its dose records |
| GET | /pets/:id/medication-courses/:courseId/doses | Authenticated household member | List scheduled and administered doses |
| POST | /pets/:id/medication-courses/:courseId/doses | Owner/editor + CSRF | Record a scheduled or administered dose |
| PUT | /pets/:id/medication-courses/:courseId/doses/:doseId | Owner/editor + CSRF | Update a dose record |
| DELETE | /pets/:id/medication-courses/:courseId/doses/:doseId | Owner/editor + CSRF | Delete a dose record |
| GET | /pets/:id/documents | Authenticated household member | List private document metadata |
| POST | /pets/:id/documents | Owner/editor + CSRF | Upload one PDF, PNG or JPEG file (10 MiB maximum) |
| GET | /pets/:id/documents/:documentId/download | Authenticated household member | Download a private document with attachment and no-store headers |
| DELETE | /pets/:id/documents/:documentId | Owner/editor + CSRF | Delete a private document |
| GET | /pets/:id/share-links | Authenticated | List share-link metadata without tokens |
| POST | /pets/:id/share-links | Authenticated + CSRF + rate-limited | Create a read-only summary link that expires within 30 days |
| DELETE | /pets/:id/share-links/:linkId | Authenticated + CSRF | Revoke a share link |
| GET | /shared/:token | Public, rate-limited | Read a limited pet summary using an expiring share token |
| GET | /calendar/feeds | Authenticated | List private calendar feed metadata without tokens |
| POST | /calendar/feeds | Authenticated + CSRF + rate-limited | Create a private iCalendar feed (1–90 days, 30 by default) |
| DELETE | /calendar/feeds/:id | Authenticated + CSRF | Revoke a calendar feed |
| GET | /calendar/:token.ics | Public, rate-limited | Download upcoming care due dates as an RFC 5545 iCalendar feed |
| GET | /persons | Authenticated | List the caller's people; admins can list all |
| GET | /persons/export.csv | Authenticated | Export the caller's people as safe CSV |
| POST | /persons | Authenticated + CSRF | Create a person owned by the caller |
| GET | /persons/:id | Authenticated | Read an owned person or any person as admin |
| PUT | /persons/:id | Authenticated + CSRF | Update an owned person or any person as admin |
| DELETE | /persons/:id | Authenticated + CSRF | Delete an owned person or any person as admin |
| GET | /persons/:id/pets | Authenticated | List visible pets belonging to a person |
| PATCH | /persons/:id/ownership | Administrator + CSRF | Explicitly transfer a person's record |
| GET | /pets | Authenticated | List the caller's pets; admins can list all |
| GET | /pets/export.csv | Authenticated | Export the caller's pets as safe CSV |
| GET | /pets/:id/profile | Authenticated | Read an owned pet's profile details |
| PUT | /pets/:id/profile | Authenticated + CSRF | Update profile details and microchip number |
| GET | /pets/:id/records | Authenticated | List a pet's care records |
| POST | /pets/:id/records | Authenticated + CSRF | Add a care record |
| PUT | /pets/:id/records/:recordId | Authenticated + CSRF | Update a care record |
| DELETE | /pets/:id/records/:recordId | Authenticated + CSRF | Delete a care record |
| GET | /pets/:id/weights | Authenticated | List dated weight entries |
| GET | /dashboard?days=30 | Authenticated | List overdue and upcoming care dates for the account |
| POST | /dashboard/records/:recordId/complete | Authenticated + CSRF | Complete a care item and atomically create its next occurrence when recurring |
| POST | /pets/:id/weights | Authenticated + CSRF | Add a weight entry |
| DELETE | /pets/:id/weights/:weightId | Authenticated + CSRF | Delete a weight entry |
| GET | /pets/species | Authenticated | List species visible to the caller |
| POST | /pets | Authenticated + CSRF | Create a pet owned by the caller, linked to a visible person |
| GET | /pets/:id | Authenticated | Read an owned pet or any pet as admin |
| PUT | /pets/:id | Authenticated + CSRF | Update an owned pet or any pet as admin |
| DELETE | /pets/:id | Authenticated + CSRF | Delete an owned pet or any pet as admin |
| PATCH | /pets/:id/ownership | Administrator + CSRF | Explicitly transfer a pet record and revoke existing household and share-link access |

### Enabling multi-factor authentication

1. Configure `MFA_ENCRYPTION_KEY` with a 32-byte hexadecimal secret before starting the backend.
2. While signed in, call `POST /api/auth/mfa/setup` with the CSRF header. The response contains a TOTP secret and an `otpauth://` URI that can be entered into an authenticator app.
3. Confirm the authenticator code with `POST /api/auth/mfa/enable`. The response contains eight one-time recovery codes (new codes contain 128 bits of randomness); store them securely because they are shown only once.
4. Future password logins return HTTP 202 with an `mfaRequired` flag and short-lived `challengeId`. Complete sign-in with `POST /api/auth/mfa/verify` and either a current six-digit TOTP code or an unused recovery code.
5. Disable MFA with `POST /api/auth/mfa/disable` after supplying a current TOTP code.

Enabling or disabling MFA increments the account's token version and clears the current session. Sign in again after changing MFA settings. Back up `MFA_ENCRYPTION_KEY`; losing it prevents decryption of enrolled authenticator secrets.

### Query parameters

People list:
- q: search name, surname or legacy pet text (maximum 200 Unicode code points).
- minAge, maxAge: inclusive age bounds.
- hasPet=true|false: include/exclude people with a legacy pet value or structured pet.
- sort=id|name|surname|age.
- order=asc|desc.

Pets list:
- q: search pet name, species, breed or owner name (maximum 200 Unicode code points).
- species: case-insensitive species filter (maximum 50 Unicode code points).
- ownerId: filter by person ID.
- minAge, maxAge: inclusive age bounds.
- sort=id|name|species|age|owner.
- order=asc|desc.

Both list endpoints accept page and pageSize (1–100). When pagination is requested, the response includes X-Total-Count, X-Page and X-Page-Size headers. Without pagination parameters, the API returns all matching records.

Example requests:

~~~http
GET /api/persons?q=ada&minAge=18&sort=surname&order=asc
Cookie: pms_session=<HttpOnly session cookie>

POST /api/persons
Cookie: pms_session=<HttpOnly session cookie>
X-CSRF-Token: <value from pms_csrf cookie>
~~~

Example person payload:

~~~json
{
  "name": "Ada",
  "surname": "Lovelace",
  "age": 36,
  "pet": null
}
~~~

Example pet payload:

~~~json
{
  "name": "Babbage",
  "species": "dog",
  "breed": "Spaniel",
  "age": 4,
  "ownerId": 1
}
~~~

Person age must be an integer from 0 to 130. Pet age is optional and, when provided, must be an integer from 0 to 100. Person name and surname, and pet name, species and owner, are required. Text fields are trimmed and bounded: person name/surname and pet name/breed (1–100 characters), pet species (1–50), and legacy person pet description (1–100). Search queries are limited to 200 Unicode code points. Control characters, bidi formatting controls and unpaired surrogates are rejected.

## Database design and migration

The database contains:
- people: person records, including the legacy free-text pet field.
- users: unique case-insensitive usernames and password hashes.
- pets: structured pet records linked to people.id by a foreign key, including optional profile fields.
- health_records: dated owner-entered care events linked to pets, including completion state and the generated next-record reference; deleting a pet cascades to its records.
- weights: dated integer gram measurements linked to pets; one measurement per pet per date.
- notification_settings: per-account verified email, timezone and reminder preferences.
- reminders: deduplicated reminder instances for a care record and due date.
- email_outbox: queued verification and reminder messages with retry state and idempotency keys.
- share_links: hashed, expiring, revocable tokens for read-only pet summaries.
- calendar_feeds: hashed, expiring, revocable tokens for read-only iCalendar subscriptions.

Foreign keys are enabled. Deleting a person cascades to that person's structured pet records. The legacy people.pet text field remains for compatibility with the original project and is not the source of structured pet records.

At startup, if the old animals table exists, its records are migrated to pets inside a transaction. The migration checks for missing person owners before copying. If orphaned records are found, the transaction rolls back and the original animals table remains intact so the data can be repaired instead of silently discarded.

The better-sqlite3 adapter preserves the route layer's promise-shaped get, all, run and exec interface, but the underlying SQLite operations are synchronous. Keep queries short; this is suitable for a small learning application, not a high-concurrency database workload.

### Pet care records (Phase 1)

Pet profiles support an optional ISO birth date, an explicit estimated-date flag, sex, neuter status, microchip number, colour, lifecycle status and notes. Microchip numbers are unique per account when supplied. Existing integer pet ages are retained for backward compatibility: an age such as "4" does not contain enough information to infer a reliable birth date, so the migration never invents one. The legacy `people.pet` text field is also retained because its contents cannot be safely converted into species-specific pet records automatically.

Health records are owner-entered events: vaccination, deworming, flea/tick treatment, medication, vet visit, surgery, test or other. Each record stores the performed date, optional next-due date and repeat interval, optional provider/person reference, batch or dose, cost in minor currency units, and notes. The application does not prescribe schedules or provide veterinary advice.

Weights are stored as positive integer grams with one entry per pet per calendar date. Pet deletion cascades to its health records and weights. All new endpoints enforce the existing account ownership boundary and emit audit events for mutations.

Dates are date-only ISO values (`YYYY-MM-DD`); the server rejects invalid calendar dates and dates in the future for performed events and weight measurements. Costs use integer minor currency units to avoid floating-point rounding.

### Care dashboard (Phase 2)

The authenticated dashboard groups incomplete records with a `next_due_on` date into overdue items and items due within a selected 1–90 day window (30 days by default). Date calculations use UTC calendar dates, not local-time durations, so month boundaries and leap days are predictable.

Marking a repeating care record complete is transactional: the source record is marked complete and its next occurrence is created in the same SQLite transaction. A stored completion timestamp and next-record reference make retries idempotent; repeating the request returns the same next-record identifier rather than creating duplicate occurrences. A record without a repeat interval is marked complete without generating another record. The application does not invent medical schedules: the owner enters the repeat interval based on professional guidance.

### Operations and privacy (Phase 3)

**Account data rights**
- `GET /api/account/export` returns the authenticated account's people, pets, health records, weights, notification settings, share-link metadata, reminders and audit events as JSON. Password hashes, MFA secrets and raw share tokens are excluded.
- `DELETE /api/account` requires the current password and CSRF proof. It deletes the user's owned people/pets and associated care data, notification settings, reminder/outbox rows and share links in one SQLite transaction. The last administrator account cannot be deleted. Historical audit events linked to the account are anonymized, and an anonymous deletion event is retained.

**Read-only sharing**
- A share token contains 256 bits of randomness; only its SHA-256 hash is stored.
- Links expire after 1–30 days (7 by default), can be revoked, and are automatically revoked when pet account ownership is transferred.
- Public summaries omit owner identity, private notes, costs and batch/dose information. Responses use `Cache-Control: no-store`; share-token paths are redacted from request logs.
- Public share reads and link creation are rate-limited.

**Email verification and reminders**
- Email addresses must be verified before reminder delivery. Verification links expire after 30 minutes and require an explicit POST confirmation; a GET only displays the confirmation form so automated link scanners do not verify addresses.
- Reminder preferences store an IANA timezone and 1–5 unique reminder lead times (1–90 days).
- A worker generates deduplicated reminders and queues messages in SQLite. Delivery is disabled unless `EMAIL_WEBHOOK_URL` and `EMAIL_WEBHOOK_TOKEN` are configured.
- The webhook receives JSON `{to, from, subject, text}`, a bearer token and an `Idempotency-Key` header. The receiving provider must honor the idempotency key because delivery is at-least-once if the worker crashes after the provider accepts a message but before SQLite records success.
- Failed deliveries use exponential backoff and become failed after eight attempts. Requests use HTTPS (except localhost in development), reject redirects and time out after ten seconds.

**Retention**
- Expired verification tokens are cleared by the worker.
- Expired or revoked share-link and calendar-feed metadata is removed 30 days after its expiry/revocation time.
- Sent/failed outbox messages are retained for 90 days.
- Completed reminders and audit events are retained for 365 days.
- Pending messages and reminders are not removed by these retention jobs.

**Docker and SQLite operations**
- The Docker image builds the Angular frontend and Express backend, serves the SPA and API from one container, runs as the non-root Node user, and stores SQLite in the persistent `/data` volume.
- Copy `.env.example` to `.env`, replace all secrets and origins, then run `docker compose up --build -d`. Configure HTTPS at a trusted reverse proxy; do not expose the container directly to the public internet without TLS and proxy hardening.
- Inspect startup with `docker compose logs -f app`. The image serves the Angular app and API from the same origin.
- Bootstrap the first administrator as a one-off command using temporary environment variables, not values committed to `.env` or shell history:

~~~bash
read -r -p "Administrator username: " BOOTSTRAP_ADMIN_USERNAME
read -r -s -p "Administrator password: " BOOTSTRAP_ADMIN_PASSWORD; echo
export BOOTSTRAP_ADMIN_USERNAME BOOTSTRAP_ADMIN_PASSWORD
docker compose run --rm -e BOOTSTRAP_ADMIN_USERNAME -e BOOTSTRAP_ADMIN_PASSWORD app node dist/scripts/bootstrap-admin.js
unset BOOTSTRAP_ADMIN_USERNAME BOOTSTRAP_ADMIN_PASSWORD
~~~

- Create an online SQLite backup with `npm run backup -- /data/backups/app.sqlite3`. Restore only to a new file with `npm run restore -- /data/backups/app.sqlite3 /data/app-restored.sqlite3`; stop the application first, check the restored database and then point `DATABASE_PATH` at the new file.
- Protect backups as sensitive data and rehearse restore procedures before relying on them.

### Optional expansion (Phase 4)

**Private iCalendar subscriptions**
- An authenticated user can create a feed URL with a 256-bit random token; only the SHA-256 hash is stored.
- Feed tokens expire after 1–90 days (30 by default), can be revoked, and are rate-limited on public access. Feed paths are redacted from request logs. Treat the URL as a bearer secret; revoke it immediately if it is exposed.
- ICS output contains upcoming incomplete care due dates for the account's pets. It omits owner identity, private notes and costs, uses RFC 5545 text escaping and 75-octet line folding, and is sent with `Cache-Control: no-store`.
- Feed metadata is included in account export and is removed with account deletion or by the retention worker.

**Deliberate deferrals**
- Household membership, medication courses/dose records and private pet documents are implemented in the API and exposed through the Angular pet shared-care page linked from each pet's detail screen.

## Tests and builds

Backend tests use Vitest and Supertest. The shared test setup configures an in-memory database so tests do not alter data/app.sqlite3. Migration tests use isolated databases to check successful migration and rollback/preservation of orphaned legacy data. Adapter tests cover scalar and array parameter binding and rejection of unsupported parameter types.

Run backend checks from the repository root:

~~~bash
npm test
npm run build
npm audit --audit-level=moderate
~~~

Run frontend checks from frontend/:

~~~bash
npm test -- --watch=false
npm run build
npm audit --audit-level=moderate
~~~

Pull requests run the backend and frontend test suites, TypeScript/Angular production builds, and dependency audits. Treat CI results for the exact commit under review as the validation record; historical baseline results do not validate later changes.

Latest successful master CI: [1 January 2027 run](https://github.com/roslindesiredziele-hash/person-management-system/actions/runs/53071184599), commit `cd3b04c`. It passed 148 backend tests across 23 files and 50 frontend tests across 15 files; backend and frontend builds and dependency-audit steps also succeeded. These counts describe that run and may change as tests are added.

## Repository structure

~~~text
person-management-system/
├── ads/                    # Data-generation exercises and seed scripts
├── scripts/                # SQLite backup and restore utilities
├── data/                   # Local SQLite database (ignored by Git)
├── frontend/
│   └── src/app/
│       ├── components/     # Login, People and Pets views/forms
│       ├── models/         # Frontend data models
│       ├── pages/          # Routed page components
│       └── services/       # API services, auth and HTTP interceptor
├── src/
│   ├── auth/               # Passwords, tokens, middleware and rate limiting
│   ├── notifications/      # Reminder generation and email outbox worker
│   ├── models/             # Backend data models
│   ├── routes/             # Auth, people and pet endpoints
│   ├── tests/              # Vitest/Supertest tests and setup
│   ├── db.ts                # SQLite adapter, schema and migration
│   ├── query.ts             # Query parsing and safe LIKE patterns
│   ├── server.ts            # Express app and API setup
│   └── validation.ts        # Request validation
├── package.json
└── README.md
~~~

See [docs/security-review.md](docs/security-review.md) for the threat model, automated attack-oriented coverage, audit retention policy and deployment limitations.

## Security model and remaining deployment considerations

This remains an academic/portfolio application and has not undergone an independent security audit. The current application implements these controls:

- **Record ownership:** people and pets have a separate `created_by` account owner. A pet's `owner_id` remains the relationship to a person and is not overwritten by account ownership. The one-time bootstrap assigns historical unowned rows to the initial administrator. Admin-only transfer endpoints explicitly change account ownership and are audited.
- **Session security:** the API issues an HttpOnly, SameSite=Strict session cookie and a separate readable CSRF cookie. Angular sends the CSRF value in `X-CSRF-Token` for unsafe requests. The session token is no longer returned to frontend JavaScript or stored in localStorage. Production cookies require HTTPS.
- **Revocation:** each user has a `token_version`; middleware compares it to the signed session claim. Logout and MFA changes increment the version and invalidate earlier sessions for that account.
- **Rate limiting:** fixed-window counters persist in SQLite and are shared by application processes using the same database file. This is not a distributed store for horizontally scaled hosts with separate databases. Keep the database on reliable storage and configure proxy trust only for known reverse proxies.
- **Audit trail:** authentication, MFA, person/pet and privacy operations are recorded. Administrators can read recent events. Passwords, session tokens, MFA secrets and raw share tokens are not written to audit metadata. The worker applies the documented 365-day audit retention policy.
- **MFA:** TOTP secrets are encrypted with AES-256-GCM using `MFA_ENCRYPTION_KEY`; accepted TOTP counters are stored to prevent code replay, recovery codes are stored as hashes and are returned only once. Administrator-only operations are blocked until the administrator enables MFA. Back up the encryption key securely. Losing it makes stored TOTP secrets unreadable.
- **Breached passwords:** registration checks the Pwned Passwords range API using k-anonymity; only the first five SHA-1 characters are sent. Registration fails closed if the screening service is unavailable. This check is not a guarantee that a password is safe.
- **Exports and browser policy:** CSV exports quote cells and neutralize spreadsheet formula prefixes. Angular's production build enables automatic CSP generation and disables inline critical CSS; Express adds restrictive CSP and security headers. Review the final deployed response headers and browser console after any frontend dependency or hosting change.
- **Administrator bootstrap:** bootstrap credentials are supplied to a one-time process through environment variables. Do not store them in shell history or deployment manifests; prefer a temporary secret-injection mechanism. Public registration is disabled by default in production.
- **Synchronous database driver:** better-sqlite3 performs synchronous operations on the Node.js event loop; this is suitable for a small learning application, not high-concurrency workloads.
- **Account deletion:** the self-service account deletion endpoint removes account-owned records transactionally after current-password confirmation. There is no separate bulk-delete endpoint for arbitrary collections.

## Dependency maintenance

The deprecated sqlite3/sqlite driver chain was replaced with better-sqlite3. The Angular toolchain and lockfiles were updated, and CI runs clean installs plus npm audit --audit-level=moderate for both applications. Dependency audit results can change over time; consult the CI run for the commit being reviewed rather than relying on historical audit results.

## License

See the repository's package.json for the current package license metadata.
