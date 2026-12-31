import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createDatabase, migrateLegacyAnimals, migratePetCareSchema, migrateSecuritySchema } from "../db.ts";

let migrationDb: ReturnType<typeof createDatabase>;

beforeEach(async () => {
    migrationDb = createDatabase(":memory:");

    await migrationDb.exec("PRAGMA foreign_keys = ON");
    await migrationDb.exec(`
        CREATE TABLE people (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            surname TEXT NOT NULL,
            age INTEGER NOT NULL,
            pet TEXT
        )
    `);
    await migrationDb.exec(`
        CREATE TABLE pets (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            species TEXT NOT NULL,
            breed TEXT,
            age INTEGER CHECK (age IS NULL OR age >= 0),
            owner_id INTEGER NOT NULL,
            FOREIGN KEY (owner_id) REFERENCES people(id) ON DELETE CASCADE
        )
    `);
    await migrationDb.exec(`
        CREATE TABLE animals (
            idA INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            species TEXT NOT NULL,
            breed TEXT NOT NULL,
            ownerId INTEGER NOT NULL,
            FOREIGN KEY (ownerId) REFERENCES people(id)
        )
    `);
});

afterEach(async () => {
    await migrationDb.close();
});

describe("legacy animals migration", () => {
    it("moves valid rows and removes the legacy table", async () => {
        const owner = await migrationDb.get<{ id: number }>(
            "INSERT INTO people (name, surname, age) VALUES (?, ?, ?) RETURNING id",
            ["Grace", "Hopper", 85]
        );
        await migrationDb.run(
            "INSERT INTO animals (name, species, breed, ownerId) VALUES (?, ?, ?, ?)",
            ["Rex", "dog", "Labrador", owner!.id]
        );

        await migrateLegacyAnimals(migrationDb);

        const pets = await migrationDb.all<{
            name: string;
            species: string;
            breed: string;
            owner_id: number;
        }[]>("SELECT name, species, breed, owner_id FROM pets");

        expect(pets).toEqual([
            { name: "Rex", species: "dog", breed: "Labrador", owner_id: owner!.id }
        ]);

        const legacyTable = await migrationDb.get(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'animals'"
        );
        expect(legacyTable).toBeUndefined();
    });

    it("preserves the legacy table and moves no rows when an owner is missing", async () => {
        const owner = await migrationDb.get<{ id: number }>(
            "INSERT INTO people (name, surname, age) VALUES (?, ?, ?) RETURNING id",
            ["Grace", "Hopper", 85]
        );

        await migrationDb.exec("PRAGMA foreign_keys = OFF");
        await migrationDb.run(
            "INSERT INTO animals (name, species, breed, ownerId) VALUES (?, ?, ?, ?)",
            ["Rex", "dog", "Labrador", owner!.id]
        );
        await migrationDb.run(
            "INSERT INTO animals (name, species, breed, ownerId) VALUES (?, ?, ?, ?)",
            ["Orphan", "cat", "Unknown", 999]
        );
        await migrationDb.exec("PRAGMA foreign_keys = ON");

        await expect(migrateLegacyAnimals(migrationDb)).rejects.toThrow(
            "row(s) reference a missing person"
        );

        const pets = await migrationDb.get<{ count: number }>(
            "SELECT COUNT(*) AS count FROM pets"
        );
        const animals = await migrationDb.get<{ count: number }>(
            "SELECT COUNT(*) AS count FROM animals"
        );
        expect(pets?.count).toBe(0);
        expect(animals?.count).toBe(2);
    });
});


describe("security schema migration", () => {
    it("adds pet profiles, contacts, health records and weights without inventing birth dates", async () => {
        await migrationDb.exec(`
            CREATE TABLE users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                username TEXT NOT NULL UNIQUE,
                password_hash TEXT NOT NULL
            )
        `);
        const user = await migrationDb.get<{ id: number }>(
            "INSERT INTO users (username, password_hash) VALUES ('owner', 'hash') RETURNING id"
        );
        const person = await migrationDb.get<{ id: number }>(
            "INSERT INTO people (name, surname, age) VALUES ('Ada', 'Lovelace', 36) RETURNING id"
        );
        const pet = await migrationDb.get<{ id: number }>(
            "INSERT INTO pets (name, species, age, owner_id) VALUES ('Pixel', 'cat', 4, ?) RETURNING id",
            person!.id
        );

        await migrateSecuritySchema(migrationDb);
        await migrationDb.run("UPDATE people SET created_by = ? WHERE id = ?", [user!.id, person!.id]);
        await migrationDb.run("UPDATE pets SET created_by = ? WHERE id = ?", [user!.id, pet!.id]);
        await migratePetCareSchema(migrationDb);
        await migratePetCareSchema(migrationDb);

        const migratedPet = await migrationDb.get<{
            age: number; birth_date: string | null; status: string; birth_date_estimated: number
        }>("SELECT age, birth_date, status, birth_date_estimated FROM pets WHERE id = ?", pet!.id);
        expect(migratedPet).toEqual({
            age: 4, birth_date: null, status: "active", birth_date_estimated: 0
        });

        const tables = await migrationDb.all<{ name: string }[]>(
            "SELECT name FROM sqlite_master WHERE type = 'table'"
        );
        expect(tables.map((row) => row.name)).toEqual(expect.arrayContaining(["health_records", "weights"]));

        await migrationDb.run(
            "INSERT INTO health_records (pet_id, kind, title, performed_on, created_by) VALUES (?, 'vaccination', 'Test', '2025-01-01', ?)",
            [pet!.id, user!.id]
        );
        await migrationDb.run(
            "INSERT INTO weights (pet_id, measured_on, weight_grams, created_by) VALUES (?, '2025-01-01', 4200, ?)",
            [pet!.id, user!.id]
        );
        await migrationDb.run("DELETE FROM pets WHERE id = ?", pet!.id);
        expect((await migrationDb.get<{ count: number }>("SELECT COUNT(*) AS count FROM health_records"))?.count).toBe(0);
        expect((await migrationDb.get<{ count: number }>("SELECT COUNT(*) AS count FROM weights"))?.count).toBe(0);
    });

    it("adds account roles, revocation, ownership, MFA, audit and persistent rate-limit tables idempotently", async () => {
        await migrationDb.exec(`
            CREATE TABLE users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                username TEXT NOT NULL UNIQUE,
                password_hash TEXT NOT NULL
            )
        `);
        await migrateSecuritySchema(migrationDb);
        await migrateSecuritySchema(migrationDb);

        const userColumns = await migrationDb.all<{ name: string }[]>("PRAGMA table_info(users)");
        const peopleColumns = await migrationDb.all<{ name: string }[]>("PRAGMA table_info(people)");
        const petColumns = await migrationDb.all<{ name: string }[]>("PRAGMA table_info(pets)");
        expect(userColumns.map((column) => column.name)).toEqual(expect.arrayContaining([
            "role", "token_version", "mfa_secret_enc", "mfa_enabled", "mfa_recovery_hashes", "mfa_last_counter"
        ]));
        expect(peopleColumns.map((column) => column.name)).toContain("created_by");
        expect(petColumns.map((column) => column.name)).toContain("created_by");

        const tables = await migrationDb.all<{ name: string }[]>(
            "SELECT name FROM sqlite_master WHERE type = 'table'"
        );
        expect(tables.map((table) => table.name)).toEqual(expect.arrayContaining([
            "audit_log", "rate_limit_buckets", "mfa_login_challenges"
        ]));
    });
});
