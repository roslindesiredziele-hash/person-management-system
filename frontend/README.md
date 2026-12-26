# Person Management System — Angular frontend

This Angular application is the frontend for the Express and better-sqlite3 API in the repository root. See the [root README](../README.md) for the complete architecture, API, configuration, and setup instructions.

## Requirements

- Node.js 22.22.3 or newer (or 24.15.0+)
- npm
- The backend running at `http://localhost:2000`

Install the frontend dependencies from this directory:

```bash
npm ci
```

## Development

Start the backend from the repository root with `npm run dev`. In a second terminal, from this directory, run:

```bash
npm run dev
```

Open `http://localhost:4200`. The development server uses `proxy.conf.json` to forward `/api` requests to the backend.

## Tests and production build

Run the Angular component and interaction tests:

```bash
npm test -- --watch=false
```

Create the production build:

```bash
npm run build
```

The build output is written to `dist/frontend` and is ignored by Git.
