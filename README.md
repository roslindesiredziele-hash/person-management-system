# Person Management System

> **Branch status:** This README describes the public `upgrade` branch. It has not yet been merged into the repository's default `master` branch; the default branch may not contain the implementation described below.

A learning-focused full-stack application for managing people and their pets, built with Angular, Express, TypeScript and better-sqlite3.

## Features

- Public read-only API and authenticated create, update and delete operations
- Registration, login and signed Bearer tokens
- People and pet CRUD, filtering, sorting and pagination
- Angular standalone components and responsive interface
- better-sqlite3 persistence, foreign keys and cascading pet deletion
- Vitest/Supertest backend tests and Angular component tests

## Requirements and installation

Node.js 22.22.3 or newer (or 24.15.0+) and npm. Angular 22.3.x requires this Node.js baseline. Install both applications using the committed lockfiles:

```bash
npm ci
cd frontend
npm ci
cd ..
```

The frontend declares `npm@11.19.1` in its `packageManager` field; use that version when installing its lockfile. Both CI jobs install npm 11.19.1 before running `npm ci`.

Start the backend with `npm run dev` (default `http://localhost:2000`). In a separate terminal run `cd frontend && npm run dev` (default `http://localhost:4200`). The frontend development server proxies `/api` requests to the backend.

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `DATABASE_PATH` | `./data/app.sqlite3` | better-sqlite3 database; tests use `:memory:` |
| `PORT` | `2000` | API port |
| `JWT_SECRET` | Random development-only secret | Required in production; configured secret must be at least **32 bytes**. Generate a cryptographically random value and do not commit it. |
| `JWT_TTL_SECONDS` | `28800` | Token lifetime, capped at 24 hours |
| `ALLOW_REGISTRATION` | enabled | Set to `false` to disable registration |
| `AUTH_RATE_LIMIT` | `30` | Login and registration attempts per IP per 15 minutes; valid range is 1–1000 |

Invalid JWT and rate-limit configuration fails during application initialization instead of silently disabling authentication controls.

Never commit real secrets or the local database. The better-sqlite3 adapter enables foreign keys. It preserves the existing `get`/`all`/`run`/`exec` interface for the route handlers, but the native operations are synchronous and execute on the Node.js event loop; keep queries short. This is appropriate for the small learning application, not high-concurrency or large-result workloads. An old `animals` table, if present, is migrated to `pets` in a transaction. The migration checks that every legacy animal has an existing person owner; if it finds orphaned rows, startup fails and the original `animals` table is retained for repair rather than silently dropping data.

## API

Reading is public; write requests and `/api/auth/me` require `Authorization: Bearer <token>`.

| Method | Endpoint | Purpose |
| --- | --- | --- |
| POST | `/api/auth/register`, `/api/auth/login` | Register or sign in |
| GET | `/api/auth/me` | Current user (authenticated) |
| GET, POST | `/api/persons` | List or create people |
| GET, PUT, DELETE | `/api/persons/:id` | Read, update or delete a person |
| GET | `/api/persons/:id/pets` | Pets owned by a person |
| GET, POST | `/api/pets` | List or create pets |
| GET | `/api/pets/species` | List species |
| GET, PUT, DELETE | `/api/pets/:id` | Read, update or delete a pet |
| GET | `/api/health` | Health check |

List endpoints support relevant filters such as `q`, `minAge`, `maxAge`, `hasPet`, `species` and `ownerId`, plus `sort`, `order`, `page` and `pageSize`. Pagination uses `X-Total-Count`, `X-Page` and `X-Page-Size` headers; without pagination parameters the endpoints return all matching records. Person ages must be non-negative safe integers; pet ages must be integers from 0 to 100.

## Testing and builds

Run the backend tests and TypeScript build from the repository root:

```bash
npm test
npm run build
```

Run the Angular tests and production build:

```bash
cd frontend
npm test -- --watch=false
npm run build
```

Backend tests configure an in-memory SQLite database through `src/tests/setup.ts`. Migration regression tests create their own in-memory database and verify both successful migration and preservation of orphaned legacy data. `db-adapter.test.ts` covers scalar and array parameter binding and rejects unsupported parameter values. On 26 December 2026, CI passed 43 backend tests across 8 files and 32 frontend tests across 8 files; both backend and frontend builds succeeded. The GitHub Actions workflow uses the committed lockfiles with `npm ci` and runs backend tests/build and frontend tests/build on pushes to `master`, `main`, `upgrade` and `portfolio/**`, and on pull requests targeting `master`, `main` or `upgrade`.

## Project structure

- `src/server.ts`, `src/routes/`: Express server and API endpoints
- `src/auth/`: Authentication, token handling and rate limiting
- `src/db.ts`, `src/validation.ts`, `src/query.ts`: Database, validation and query parsing
- `src/tests/`: Backend tests
- `frontend/`: Angular application and component tests
- `ads/`: Data generation exercises and seed script
- `data/`: Local SQLite database directory (database ignored by Git)

## Design decisions and limitations

- Frontend lists currently filter and paginate locally; the API independently supports server-side filtering and pagination.
- The legacy person `pet` text field is retained for compatibility; structured pets are stored separately.
- Any authenticated user can modify any record; there is no ownership-based authorization or roles.
- Tokens are stored in browser `localStorage`, with no refresh-token or revocation mechanism. Protect the application against XSS and use HTTPS for real credentials.
- Rate limiting is in-memory and per process, not a distributed control. When deployed behind a reverse proxy, configure Express proxy trust deliberately so client IPs are interpreted correctly.
- There is deliberately no collection-wide bulk-delete endpoint; people are deleted one record at a time.
- Authentication is stateless: a token for a deleted account remains cryptographically valid until expiry because there is no token revocation list.
- **Dependency remediation:** replaced the deprecated `sqlite3`/`sqlite` driver stack with `better-sqlite3@13.2.0`, and updated the Angular toolchain to patched 22.3.x releases. The backend lockfile no longer contains `sqlite3`, `sqlite`, `node-gyp` or `tar`; both backend and frontend `npm audit` checks reported zero vulnerabilities in CI on 26 December 2026. CI now runs `npm audit --audit-level=moderate` after each clean install.

This is an academic/portfolio learning project, not a production-ready identity or multi-user authorization system.
