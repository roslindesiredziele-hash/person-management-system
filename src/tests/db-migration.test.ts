import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createDatabase, migrateLegacyAnimals, migrateSecuritySchema, migratePetCareSchema, migrateCareDashboardSchema, migrateOperationsPrivacySchema, migrateOptionalExpansionSchema } from "../db.ts";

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
        await migratePetCareSchema(migrationDb);
        await migratePetCareSchema(migrationDb);
        await migrateCareDashboardSchema(migrationDb);
        await migrateCareDashboardSchema(migrationDb);
        await migrateOperationsPrivacySchema(migrationDb);
        await migrateOperationsPrivacySchema(migrationDb);
        await migrateOptionalExpansionSchema(migrationDb);
        await migrateOptionalExpansionSchema(migrationDb);

        const userColumns = await migrationDb.all<{ name: string }[]>("PRAGMA table_info(users)");
        const peopleColumns = await migrationDb.all<{ name: string }[]>("PRAGMA table_info(people)");
        const petColumns = await migrationDb.all<{ name: string }[]>("PRAGMA table_info(pets)");
        const recordColumns = await migrationDb.all<{ name: string }[]>("PRAGMA table_info(health_records)");
        expect(userColumns.map((column) => column.name)).toEqual(expect.arrayContaining([
            "role", "token_version", "mfa_secret_enc", "mfa_enabled", "mfa_recovery_hashes", "mfa_last_counter"
        ]));
        expect(peopleColumns.map((column) => column.name)).toContain("created_by");
        expect(petColumns.map((column) => column.name)).toEqual(expect.arrayContaining([
            "created_by", "birth_date", "birth_date_estimated", "sex", "neutered",
            "microchip_number", "colour", "status", "notes"
        ]));
        expect(recordColumns.map((column) => column.name)).toEqual(expect.arrayContaining([
            "completed_at", "next_record_id"
        ]));

        const tables = await migrationDb.all<{ name: string }[]>(
            "SELECT name FROM sqlite_master WHERE type = 'table'"
        );
        expect(tables.map((table) => table.name)).toEqual(expect.arrayContaining([
            "audit_log", "rate_limit_buckets", "mfa_login_challenges", "health_records", "weights", "notification_settings", "reminders", "email_outbox", "share_links", "calendar_feeds"
        ]));
    });
});
