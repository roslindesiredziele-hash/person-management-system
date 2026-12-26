# Person Management System

A learning-focused full-stack application for managing people and their pets, built with Angular, Express, TypeScript and SQLite.

## Features

- Public read-only API and authenticated create, update and delete operations
- Registration, login and signed Bearer tokens
- People and pet CRUD, filtering, sorting and pagination
- Angular standalone components and responsive interface
- SQLite persistence, foreign keys and cascading pet deletion
- Vitest/Supertest backend tests and Angular component tests

## Requirements and installation

Node.js 22 or newer and npm. Install both applications using the committed lockfiles:

```bash
npm ci
cd frontend
npm ci
cd ..
```

Start the backend with `npm run dev` (default `<scrubbed-url-domain>). In a separate terminal run `cd frontend && npm run dev` (default `<scrubbed-url-domain>). The frontend development server proxies `/api` requests to the backend.

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `DATABASE_PATH` | `./data/app.sqlite3` | SQLite database; tests use `:memory:` |
| `PORT` | `2000` | API port |
| `JWT_SECRET` | Random development-only secret | Required in production; configured secret must be at least **32 bytes**. Generate a cryptographically random value and do not commit it. |
| `JWT_TTL_SECONDS` | `28800` | Token lifetime, capped at 24 hours |
| `ALLOW_REGISTRATION` | enabled | Set to `false` to disable registration |
| `AUTH_RATE_LIMIT` | `30` | Attempts per IP per 15 minutes |

Never commit real secrets or the local database. The SQLite connection enables foreign keys. An old `animals` table, if present, is migrated to `pets` in a transaction and removed.

## API

Reading is public; write requests and `/api/auth/me` require `Authorization: Bearer <token>`.

| Method | Endpoint | Purpose |
| --- | --- | --- |
| POST | `/api/auth/register`, `/api/auth/login` | Register or sign in |
| GET | `/api/auth/me` | Current user (authenticated) |
| GET, POST | `/api/persons` | List or create people |
| GET, PUT, DELETE | `/api/persons/:id` | Read, update or delete a person |
| GET | `/api/persons/:id/pets` | Pets owned by a person |
| DELETE | `/api/persons` | Delete all people (authenticated) |
| GET, POST | `/api/pets` | List or create pets |
| GET | `/api/pets/species` | List species |
| GET, PUT, DELETE | `/api/pets/:id` | Read, update or delete a pet |
| GET | `/api/health` | Health check |

List endpoints support relevant filters such as `q`, `minAge`, `maxAge`, `hasPet`, `species` and `ownerId`, plus `sort`, `order`, `page` and `pageSize`. Pagination uses `X-Total-Count`, `X-Page` and `X-Page-Size` headers; without pagination parameters the endpoints return all matching records.

## Testing and builds

```bash
npm test
npm run build
cd frontend
npm test -- --watch=false
npm run build
```

Backend tests configure an in-memory SQLite database through `src/tests/setup.ts`. These commands should be rerun after any change; passing tests from earlier commits do not verify subsequent changes.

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
- Rate limiting is in-memory and per process, not a distributed control.
- The frontend does not provide a bulk-delete button, although the authenticated API supports bulk deletion.
- A previously reported transitive `tar` dependency security advisory remains to be assessed and resolved using a compatible upstream dependency update; no remediation is claimed here.

This is an academic/portfolio learning project, not a production-ready identity or multi-user authorization system.
