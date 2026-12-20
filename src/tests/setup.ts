// Use an in-memory SQLite database so tests never touch data/app.sqlite3.
process.env.DATABASE_PATH = ':memory:';
