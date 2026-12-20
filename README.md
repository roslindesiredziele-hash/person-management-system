## Person Management System

Person Management System is a full-stack web application for storing and managing person records. It demonstrates client-server communication, REST API design, database persistence, reactive forms, automated testing, and sample data generation using Faker.

This is a learning project built to practise full-stack development with Angular, Express.js, SQLite, and TypeScript.

### Features

- Full CRUD operations through a REST API
- Angular frontend built with standalone components
- Frontend create, list, search, pagination, edit, and delete interactions
- Reactive Forms with required-field and non-negative whole-number validation
- Angular Signals for state management
- SQLite database persistence
- Express.js backend with route-based architecture
- Validation of incoming requests
- Faker-powered sample data generation
- Delete single records or clear the entire database
- Backend CRUD integration tests using Vitest and Supertest with an in-memory SQLite database
- Angular interaction tests for form submission, search, pagination, editing, validation, and deletion

### Files

- `src/server.ts` — Express application bootstrap and middleware configuration
- `src/routes/person-routes.ts` — API endpoints and request validation
- `src/models/person_model.ts` — Person and PersonDb interfaces
- `src/db.ts` — SQLite connection and table initialization
- `src/tests/person-routes.test.ts` — automated CRUD integration tests
- `ads/gendata.ts` — original data generation laboratory exercise
- `ads/genfake-data.ts` — SQLite database seeding utility using Faker
- `frontend/` — Angular application
- `data/` — directory for the runtime-generated SQLite database
- `people` — the entity currently exposed through the REST API
- `animals` — an additional SQLite table initialized by `src/db.ts`; animal CRUD is not currently exposed by the API

The SQLite database is created and initialized by `src/db.ts` when the backend
starts. It is not committed; run the sample-data generator if you want seeded
records. The backend accepts `DATABASE_PATH` to select a database file; tests set
it to `:memory:` before importing the application, so test requests cannot alter
the developer's `data/app.sqlite3` database.

### Requirements

- Node.js 22 or newer (the GitHub Actions workflow uses Node.js 22)
- npm (use the committed lockfiles with `npm ci`)
- No separately managed database server is required; the application uses SQLite through its Node.js dependencies

### Installation

Install the backend dependencies from the repository root:

```bash
npm ci
```

Install the Angular frontend dependencies:

```bash
cd frontend
npm ci
cd ..
```

Run the backend and frontend in separate terminals. Keep each command running while using the application.

### Run the backend

From the repository root:

```bash
npm run dev
```

The Express API listens at:

```text
http://localhost:2000
```

### Run the frontend

In a second terminal:

```bash
cd frontend
npm run dev
```

Open the Angular application at:

```text
http://localhost:4200
```

The frontend development command uses the project's proxy configuration for API requests.

### Build the applications

Build the backend from the repository root:

```bash
npm run build
```

Build the Angular frontend:

```bash
cd frontend
npm run build
```

### Generate sample data

Generate 25 fake people:

```bash
npm run gfd
```

Generate a custom number of records:

```bash
npm run gfd -- 100
```

Example:

```bash
npm run gfd -- 500
```

Each generated person is inserted directly into the SQLite database.

### Run automated tests

Run the backend integration tests from the repository root:

```bash
npm test
```

Run the Angular component and interaction tests:

```bash
cd frontend
npm test -- --watch=false
```

These are the same backend and frontend test commands used by the GitHub Actions workflow. The backend tests use Supertest with Vitest and an isolated in-memory SQLite database. The frontend tests cover form submission, search, pagination, editing, validation, and deletion.

The backend API tests cover:

- GET `/api/persons` and GET `/api/persons/:id`
- POST `/api/persons`
- PUT `/api/persons/:id`
- DELETE `/api/persons/:id`
- DELETE `/api/persons`
- Invalid request handling and missing-record behavior

To run the same checks as CI, execute the backend commands from the repository root, then the frontend commands from `frontend/`:

```bash
npm ci
npm test
npm run build
cd frontend
npm ci
npm test -- --watch=false
npm run build
```

### Example

Request:

```http
POST /api/persons
```

Body:

```json
{
  "name": "John",
  "surname": "Doe",
  "age": 25,
  "pet": "Dog"
}
```

Response:

```json
{
  "id": 1,
  "name": "John",
  "surname": "Doe",
  "age": 25,
  "pet": "Dog"
}
```

### API notes

- IDs are generated automatically using SQLite AUTOINCREMENT.
- Names and surnames cannot be empty.
- Age must be a non-negative number; the frontend additionally requires a whole number.
- Pet names are optional.
- Invalid requests return appropriate HTTP status codes.
- DELETE `/api/persons` removes all records and resets the ID sequence.
- PUT `/api/persons/:id` returns the updated person using SQLite's `RETURNING` clause.

### Current limitations

- No authentication or authorization.
- The frontend does not currently expose a button for clearing the entire people table; single-record deletion is available.
- Backend tests use an isolated in-memory SQLite database. The normal application database remains file-backed.
- The `animals` table is initialized in SQLite but is not exposed through the REST API.

### Why implement this?

The purpose of this project is to practise full-stack web application development. The project covers REST API design, Angular component architecture, SQLite persistence, request validation, CRUD operations, integration testing, and sample data generation while maintaining a clean separation between frontend, backend, and database layers.