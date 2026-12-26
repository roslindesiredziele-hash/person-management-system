import sqlite3 from "sqlite3";
import { open } from "sqlite";

export const db = await open({
    filename: process.env.DATABASE_PATH ?? './data/app.sqlite3',
    driver: sqlite3.Database
});

// Enforce foreign keys so deleting a person also removes their pets.
await db.exec('PRAGMA foreign_keys = ON');

await db.exec(`
    CREATE TABLE IF NOT EXISTS people (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        surname TEXT NOT NULL,
        age INTEGER NOT NULL,
        pet TEXT
    )
`);

await db.exec(`
    CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT NOT NULL UNIQUE COLLATE NOCASE,
        password_hash TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
`);

await db.exec(`
    CREATE TABLE IF NOT EXISTS pets (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        species TEXT NOT NULL,
        breed TEXT,
        age INTEGER CHECK (age IS NULL OR age >= 0),
        owner_id INTEGER NOT NULL,
        FOREIGN KEY (owner_id) REFERENCES people(id) ON DELETE CASCADE
    )
`);

await db.exec('CREATE INDEX IF NOT EXISTS idx_pets_owner ON pets(owner_id)');

// Earlier versions created an unused `animals` table. Move any rows into `pets`, then drop it.
const legacyAnimals = await db.get("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'animals'");
if (legacyAnimals) {
    await db.exec('BEGIN TRANSACTION');
    try {
        await db.exec(`
            INSERT INTO pets (name, species, breed, owner_id)
            SELECT name, species, breed, ownerId FROM animals WHERE ownerId IN (SELECT id FROM people)
        `);
        await db.exec('DROP TABLE animals');
        await db.exec('COMMIT');
    } catch (error) {
        await db.exec('ROLLBACK');
        throw error;
    }
}
