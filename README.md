# Person Management System

A learning-focused full-stack application for managing people and their pets. The default master branch contains the expanded implementation described in this document.

**Stack:** TypeScript, Node.js, Express 5, better-sqlite3, Angular 22, Vitest and Supertest.

## Features

### Backend
- REST API for people and pets.
- Public read endpoints; registration, login and authenticated write endpoints.
- Password hashing with Node.js scrypt.
- Signed Bearer tokens with configurable expiry.
- Login and registration rate limiting.
- Shared input validation and safe query parsing.
- Filtering, sorting and pagination for people and pets.
- SQLite foreign-key enforcement and cascading pet deletion when a person is deleted.
- Transactional migration of the legacy animals table into pets.
- JSON error handling and a health endpoint.

### Angular frontend
- Standalone Angular application with People, Pets and Login views.
- Public browsing of people and pets.
- Authenticated add, edit and delete controls.
- People search, age filters, pet filters, sorting and pagination.
- Pet search, species and owner filters, sorting and pagination.
- Login/registration form and sign-in/sign-out navigation.
- HTTP interceptor that attaches Bearer tokens and handles unauthorized API responses.
- Responsive layout with guest-aware controls.

The frontend currently performs list filtering, sorting and pagination locally after loading the public list. The backend independently supports server-side filtering and pagination for API clients.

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

The API listens on http://localhost:2000 by default.

In a second terminal, start Angular:

~~~bash
cd frontend
npm run dev
~~~

The frontend development server listens on http://localhost:4200 and proxies /api requests to the backend at http://localhost:2000.

For a production frontend bundle:

~~~bash
cd frontend
npm run build
~~~

The Angular build is written to frontend/dist/frontend. The backend TypeScript build writes to dist/; run it from the repository root with npm run build.

## Configuration

| Variable | Default | Description |
| --- | --- | --- |
| PORT | 2000 | Express listening port |
| DATABASE_PATH | ./data/app.sqlite3 | SQLite database file path; tests use an in-memory database |
| JWT_SECRET | Random per-process development secret | Required in production; configured secrets must contain at least 32 bytes |
| JWT_TTL_SECONDS | 28800 | Token lifetime in seconds; valid range is 1–86400 |
| ALLOW_REGISTRATION | Enabled | Set to false to disable new account registration |
| AUTH_RATE_LIMIT | 30 | Maximum login/registration attempts per IP per 15-minute window; valid range is 1–1000 |

Generate a cryptographically random secret for deployments and provide it through the environment. Do not commit .env files, secrets or the local database. The development secret is generated randomly at process startup, so development tokens become invalid after a server restart.

## API reference

All routes are prefixed with /api. Read operations are public. Write operations and GET /auth/me require an Authorization: Bearer <token> header.

| Method | Endpoint | Access | Description |
| --- | --- | --- | --- |
| GET | /health | Public | Health check |
| POST | /auth/register | Public, rate-limited | Create an account |
| POST | /auth/login | Public, rate-limited | Authenticate and receive a token |
| GET | /auth/me | Authenticated | Return the current token subject |
| GET | /persons | Public | List people |
| POST | /persons | Authenticated | Create a person |
| GET | /persons/:id | Public | Read one person |
| PUT | /persons/:id | Authenticated | Update a person |
| DELETE | /persons/:id | Authenticated | Delete one person |
| GET | /persons/:id/pets | Public | List pets belonging to a person |
| GET | /pets | Public | List pets |
| POST | /pets | Authenticated | Create a pet |
| GET | /pets/species | Public | List distinct species |
| GET | /pets/:id | Public | Read one pet |
| PUT | /pets/:id | Authenticated | Update a pet |
| DELETE | /pets/:id | Authenticated | Delete one pet |

### Query parameters

People list:
- q: search name, surname or legacy pet text.
- minAge, maxAge: inclusive age bounds.
- hasPet=true|false: include/exclude people with a legacy pet value or structured pet.
- sort=id|name|surname|age.
- order=asc|desc.

Pets list:
- q: search pet name, species, breed or owner name.
- species: case-insensitive species filter.
- ownerId: filter by person ID.
- minAge, maxAge: inclusive age bounds.
- sort=id|name|species|age|owner.
- order=asc|desc.

Both list endpoints accept page and pageSize (1–100). When pagination is requested, the response includes X-Total-Count, X-Page and X-Page-Size headers. Without pagination parameters, the API returns all matching records.

Example requests:

~~~http
GET /api/persons?q=ada&minAge=18&sort=surname&order=asc
GET /api/pets?species=dog&ownerId=2&page=1&pageSize=10
Authorization: Bearer <token>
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

Person age must be a non-negative safe integer. Pet age is optional and, when provided, must be an integer from 0 to 100. Person name and surname, and pet name, species and owner, are required.

## Database design and migration

The database contains:
- people: person records, including the legacy free-text pet field.
- users: unique case-insensitive usernames and password hashes.
- pets: structured pet records linked to people.id by a foreign key.

Foreign keys are enabled. Deleting a person cascades to that person's structured pet records. The legacy people.pet text field remains for compatibility with the original project and is not the source of structured pet records.

At startup, if the old animals table exists, its records are migrated to pets inside a transaction. The migration checks for missing person owners before copying. If orphaned records are found, the transaction rolls back and the original animals table remains intact so the data can be repaired instead of silently discarded.

The better-sqlite3 adapter preserves the route layer's promise-shaped get, all, run and exec interface, but the underlying SQLite operations are synchronous. Keep queries short; this is suitable for a small learning application, not a high-concurrency database workload.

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

Verified locally on 26 December 2026:
- Backend: 43 tests passed across 8 files; TypeScript build passed.
- Frontend: 32 tests passed across 8 files; Angular production build passed.
- GitHub Actions: clean installs, dependency audits, tests and builds are configured for backend and frontend.

These are dated verification results, not a guarantee that every future dependency or environment will behave identically.

## Repository structure

~~~text
person-management-system/
├── ads/                    # Data-generation exercises and seed scripts
├── data/                   # Local SQLite database (ignored by Git)
├── frontend/
│   └── src/app/
│       ├── components/     # Login, People and Pets views/forms
│       ├── models/         # Frontend data models
│       ├── pages/          # Routed page components
│       └── services/       # API services, auth and HTTP interceptor
├── src/
│   ├── auth/               # Passwords, tokens, middleware and rate limiting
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

## Security model and known limitations

This is an academic/portfolio learning project, not a production-ready identity or multi-user authorization system.

- **Authentication is not record ownership.** Any authenticated user can currently create, update and delete any person or pet record. There are no roles or per-record ownership checks.
- **Browser token storage.** The Angular application stores the signed token in localStorage. JavaScript running in the page can access it; an XSS vulnerability could expose it. Use HTTPS and do not use real credentials on an untrusted deployment.
- **No token revocation.** Tokens are stateless and remain cryptographically valid until expiry. Signing out clears the browser copy but does not revoke a token already copied elsewhere. A token for a deleted user also remains valid until expiry.
- **In-memory rate limiting.** Limits are per process and are reset on restart. Multi-instance deployments need a shared rate-limit store. Configure Express proxy trust carefully when running behind a reverse proxy so client IPs are interpreted correctly.
- **Synchronous database driver.** better-sqlite3 performs synchronous operations on the Node.js event loop.
- **No bulk-delete endpoint.** Records are deleted individually.

## Dependency maintenance

The deprecated sqlite3/sqlite driver chain was replaced with better-sqlite3. The Angular toolchain and lockfiles were updated, and CI runs clean installs plus npm audit --audit-level=moderate for both applications. The final CI verification on 26 December 2026 reported zero audit findings for both dependency trees.

## License

See the repository's package.json for the current package license metadata.
