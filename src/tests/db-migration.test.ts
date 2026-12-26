import sqlite3 from 'sqlite3';
import { open } from 'sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { migrateLegacyAnimals } from '../db.ts';

let migrationDb: Awaited<ReturnType<typeof open>>;

beforeEach(async () => {
    migrationDb = await open({
        filename: ':memory:',
        driver: sqlite3.Database
    });

    await migrationDb.exec('PRAGMA foreign_keys = ON');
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

describe('legacy animals migration', () => {
    it('moves valid rows and removes the legacy table', async () => {
        const owner = await migrationDb.get<{ id: number }>(
            'INSERT INTO people (name, surname, age) VALUES (?, ?, ?) RETURNING id',
            ['Grace', 'Hopper', 85]
        );
        await migrationDb.run(
            'INSERT INTO animals (name, species, breed, ownerId) VALUES (?, ?, ?, ?)',
            ['Rex', 'dog', 'Labrador', owner!.id]
        );

        await migrateLegacyAnimals(migrationDb);

        const pets = await migrationDb.all<{ name: string; species: string; breed: string; owner_id: number }[]>(
            'SELECT name, species, breed, owner_id FROM pets'
        );
        expect(pets).toEqual([
            { name: 'Rex', species: 'dog', breed: 'Labrador', owner_id: owner!.id }
        ]);

        const legacyTable = await migrationDb.get(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'animals'"
        );
        expect(legacyTable).toBeUndefined();
    });

    it('preserves the legacy table and moves no rows when an owner is missing', async () => {
        const owner = await migrationDb.get<{ id: number }>(
            'INSERT INTO people (name, surname, age) VALUES (?, ?, ?) RETURNING id',
            ['Grace', 'Hopper', 85]
        );

        await migrationDb.exec('PRAGMA foreign_keys = OFF');
        await migrationDb.run(
            'INSERT INTO animals (name, species, breed, ownerId) VALUES (?, ?, ?, ?)',
            ['Rex', 'dog', 'Labrador', owner!.id]
        );
        await migrationDb.run(
            'INSERT INTO animals (name, species, breed, ownerId) VALUES (?, ?, ?, ?)',
            ['Orphan', 'cat', 'Unknown', 999]
        );
        await migrationDb.exec('PRAGMA foreign_keys = ON');

        await expect(migrateLegacyAnimals(migrationDb)).rejects.toThrow(
            'row(s) reference a missing person'
        );

        const pets = await migrationDb.get<{ count: number }>('SELECT COUNT(*) AS count FROM pets');
        const animals = await migrationDb.get<{ count: number }>('SELECT COUNT(*) AS count FROM animals');
        expect(pets?.count).toBe(0);
        expect(animals?.count).toBe(2);
    });
});
