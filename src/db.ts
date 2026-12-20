import sqlite3 from "sqlite3";
import { open } from "sqlite";

export const db = await open({
    filename: process.env.DATABASE_PATH ?? './data/app.sqlite3',
    driver: sqlite3.Database
});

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
    CREATE TABLE IF NOT EXISTS animals (
        idA INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        species TEXT NOT NULL,
        breed TEXT NOT NULL,
        ownerId INTEGER NOT NULL,
        FOREIGN KEY (ownerId) REFERENCES people(id)
    )
`);