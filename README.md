## Person Management System

Person Management System is a full-stack web application for managing people and their pets. It demonstrates client-server communication, REST API design, token-based authentication, database persistence, filtering and pagination, reactive forms, a responsive Angular interface, automated testing, and sample data generation with Faker.

This is a learning project built to practise full-stack development with Angular, Express.js, SQLite, and TypeScript.

### Features

- REST API with full CRUD for **people** and **pets** (every pet belongs to a person)
- **Authentication**: register and sign in; reading is public, creating, editing and deleting require a Bearer token
- **Filtering, sorting and pagination** in the API (`q`, `minAge`, `maxAge`, `hasPet`, `species`, `ownerId`, `sort`, `order`, `page`, `pageSize`)
- Angular frontend built with standalone components and Signals: people page, pets page, sign-in page
- Responsive layout: the navigation reflows on phones and every table turns into labelled cards below 720 px; light and dark colour schemes follow the operating system
- Reactive Forms with required-field and non-negative whole-number validation
- SQLite persistence with foreign keys (deleting a person deletes their pets)
- Faker-powered sample data generation for people and pets
- Backend integration tests (Vitest and Supertest, in-memory SQLite) and Angular interaction tests

### Files

- `src/server.ts` — Express application bootstrap, route mounting and error handling
- `src/routes/person-routes.ts` — people endpoints, filters and pagination
- `src/routes/pet-routes.ts` — pets endpoints, filters and pagination
- `src/routes/auth-routes.ts` — register, login and `me`
- `src/auth/` — password hashing and tokens (`crypto.ts`), configuration, Bearer-token middleware, login rate limiter
- `src/validation.ts`, `src/query.ts` — request validation and query-string parsing
- `src/models/` — TypeScript interfaces
- `src/db.ts` — SQLite connection and table initialisation (`people`, `pets`, `users`)
- `src/tests/` — backend tests
- `ads/gendata.ts` — original data generation laboratory exercise
- `ads/genfake-data.ts` — seeds the database with fake people and pets
- `frontend/` — Angular application
- `data/` — directory for the runtime-generated SQLite database

The SQLite database is created by `src/db.ts` when the backend starts. It is not committed. Tests set `DATABASE_PATH` to `:memory:` before importing the application, so test requests cannot alter your `data/app.sqlite3`.

An earlier version created an unused `animals` table. On start-up its rows (if any) are copied into `pets` and the table is dropped.

### Requirements

- Node.js 22 or newer (the GitHub Actions workflow uses Node.js 22)
- npm (use the committed lockfiles with `npm ci`)
- No separate database server: SQLite runs through the Node.js dependencies

### Installation

```bash
npm ci
cd frontend
npm ci
cd ..
```

Run the backend and frontend in separate terminals.

### Run the backend

```bash
npm run dev
```

The API listens at `http://localhost:2000` (set `PORT` to change it).

### Run the frontend

```bash
cd frontend
npm run dev
```

Open `http://localhost:4200`. The development server proxies `/api` to the backend.

### Configuration

| Variable | Default | Purpose |
|---|---|---|
| `DATABASE_PATH` | `./data/app.sqlite3` | SQLite file (`:memory:` in tests) |
| `PORT` | `2000` | API port |
| `JWT_SECRET` | development-only value | Secret used to sign tokens. **Required in production** (at least 16 characters); the server refuses to issue tokens without it when `NODE_ENV=production` |
| `JWT_TTL_SECONDS` | `28800` (8 hours) | Token lifetime |
| `ALLOW_REGISTRATION` | enabled | Set to `false` to disable `POST /api/auth/register` |
| `AUTH_RATE_LIMIT` | `30` | Register and login attempts allowed per IP address every 15 minutes |

### Build the applications

```bash
npm run build
cd frontend
npm run build
```

### Generate sample data

```bash
npm run gfd            # 25 people, roughly half of them with one or two pets
npm run gfd -- 100     # a custom number of people
```

### API

Reading is public. Requests marked 🔒 need the header `Authorization: Bearer <token>`.

| Method | Path | Description |
|---|---|---|
| POST | `/api/auth/register` | Create an account; returns `{ token, user }` |
| POST | `/api/auth/login` | Sign in; returns `{ token, user }` |
| GET | `/api/auth/me` 🔒 | The signed-in user |
| GET | `/api/persons` | List people (filters below) |
| GET | `/api/persons/:id` | One person, including `petCount` |
| GET | `/api/persons/:id/pets` | The pets of one person |
| POST | `/api/persons` 🔒 | Create a person |
| PUT | `/api/persons/:id` 🔒 | Update a person |
| DELETE | `/api/persons/:id` 🔒 | Delete a person and their pets |
| DELETE | `/api/persons` 🔒 | Delete everyone and reset the id counters |
| GET | `/api/pets` | List pets (filters below) |
| GET | `/api/pets/species` | Distinct species, for filter menus |
| GET | `/api/pets/:id` | One pet, including `ownerName` |
| POST | `/api/pets` 🔒 | Create a pet |
| PUT | `/api/pets/:id` 🔒 | Update a pet |
| DELETE | `/api/pets/:id` 🔒 | Delete a pet |
| GET | `/api/health` | Health check |

**People filters:** `q` (name, surname or pet label), `minAge`, `maxAge`, `hasPet=true|false` (true when the free-text pet label is set or the person owns registered pets), `sort=id|name|surname|age`, `order=asc|desc`.

**Pet filters:** `q` (name, species, breed or owner), `species` (case-insensitive), `ownerId`, `minAge`, `maxAge`, `sort=id|name|species|age|owner`, `order=asc|desc`.

**Pagination:** add `page` and/or `pageSize` (1–100, default 10). The body is always a JSON array; the number of matches is returned in the `X-Total-Count` header, with `X-Page` and `X-Page-Size` when paginated. Without `page` or `pageSize` the whole list is returned.

Invalid query values return `400` with `{ "error": "wrong <parameter>" }`.

**Example**

```http
POST /api/persons
Authorization: Bearer <token>
```

```json
{ "name": "John", "surname": "Doe", "age": 25, "pet": "Dog" }
```

```json
{ "id": 1, "name": "John", "surname": "Doe", "age": 25, "pet": "Dog" }
```

```http
POST /api/pets
Authorization: Bearer <token>
```

```json
{ "name": "Rex", "species": "dog", "breed": "Labrador", "age": 3, "ownerId": 1 }
```

### Validation rules

- People: name and surname are non-blank strings; age is a finite number, 0 or more (the frontend additionally requires a whole number); the pet label is optional and, when given, must not be blank.
- Pets: name and species are non-blank strings; breed is optional; age is optional and must be a whole number from 0 to 100; `ownerId` must be an existing person.
- Accounts: username of 3–32 characters (letters, digits, dot, dash, underscore); password of 8–128 characters. Passwords are stored as scrypt hashes; tokens are HS256-signed with Node's built-in `crypto`, so no extra dependency is needed.

### Run automated tests

```bash
npm test                          # backend (Vitest, Supertest, in-memory SQLite)
cd frontend
npm test -- --watch=false         # Angular component and service tests
```

The backend tests cover people and pet CRUD, authentication (and that writes need a token), filters, sorting, pagination, cascading deletes, query validation, password hashing and token signing. The frontend tests cover the app shell, sign-in, the people and pets lists (search, filters, sorting, pagination, editing, deletion), the auth service and the request interceptor.

To run the same checks as CI:

```bash
npm ci
npm test
npm run build
cd frontend
npm ci
npm test -- --watch=false
npm run build
```

### Design notes

- The Angular lists search, filter, sort and paginate **in the browser** over the loaded data. The API supports the same operations on the server for other clients and larger data sets; the frontend does not use those query parameters yet.
- The free-text `pet` column on a person is kept for backwards compatibility. Registered pets live in the `pets` table.
- The in-memory demo route `/api/personstab` from earlier versions was removed.

### Current limitations

- Any signed-in user can change any record: there are no roles or per-user ownership.
- Registration is open by default; set `ALLOW_REGISTRATION=false` for a closed deployment.
- The token is kept in the browser's `localStorage`, which is simple but readable by any script on the page; there are no refresh tokens or token revocation.
- The login rate limiter is in memory and per process.
- The API should be served over HTTPS wherever real passwords are used.
- The frontend does not expose a "delete everyone" button; the API endpoint exists.

### Why implement this?

The purpose of this project is to practise full-stack web application development: REST API design, authentication, Angular component architecture, SQLite persistence, request validation, CRUD operations, integration testing and sample data generation, with a clear separation between frontend, backend and database layers.
