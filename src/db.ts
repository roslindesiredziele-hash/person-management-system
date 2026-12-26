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

/**
 * Migrates the legacy animals table without silently discarding rows whose
 * owner no longer exists. On invalid legacy data the transaction is rolled
 * back and the original table is retained for manual repair.
 */
export async function migrateLegacyAnimals(database: typeof db = db): Promise<void> {
    const legacyAnimals = await database.get(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'animals'"
    );

    if (!legacyAnimals) {
        return;
    }

    await database.exec('BEGIN IMMEDIATE');
    try {
        const orphaned = await database.get<{ count: number }>(`
            SELECT COUNT(*) AS count
            FROM animals AS a
            LEFT JOIN people AS p ON p.id = a.ownerId
            WHERE p.id IS NULL
        `);

        if ((orphaned?.count ?? 0) > 0) {
            throw new Error(
                `Cannot migrate legacy animals: ${orphaned!.count} row(s) reference a missing person. The animals table was left intact.`
            );
        }

        await database.exec(`
            INSERT INTO pets (name, species, breed, owner_id)
            SELECT name, species, breed, ownerId FROM animals
        `);
        await database.exec('DROP TABLE animals');
        await database.exec('COMMIT');
    } catch (error) {
        await database.exec('ROLLBACK');
        throw error;
    }
}

await migrateLegacyAnimals();
