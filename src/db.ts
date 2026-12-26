import Database from "better-sqlite3";

type SqlValue = string | number | bigint | null | Buffer | Uint8Array;

interface StatementLike {
    get(...params: SqlValue[]): unknown;
    all(...params: SqlValue[]): unknown[];
    run(...params: SqlValue[]): { changes: number };
}

export interface DatabaseConnection {
    get<T>(sql: string, params?: unknown): Promise<T | undefined>;
    all<T>(sql: string, params?: unknown): Promise<T>;
    run(sql: string, params?: unknown): Promise<{ changes: number }>;
    exec(sql: string): Promise<void>;
    close(): Promise<void>;
}

function toParameters(params: unknown): SqlValue[] {
    if (params === undefined) {
        return [];
    }

    const values = Array.isArray(params) ? params : [params];

    return values.map((value): SqlValue => {
        if (
            value === null ||
            typeof value === "string" ||
            typeof value === "number" ||
            typeof value === "bigint" ||
            Buffer.isBuffer(value) ||
            value instanceof Uint8Array
        ) {
            return value;
        }

        throw new TypeError("Unsupported SQLite parameter type");
    });
}

/**
 * Small promise-shaped adapter around better-sqlite3.
 *
 * The adapter preserves the existing get/all/run/exec call sites while using
 * better-sqlite3's synchronous native API internally. Queries are therefore
 * synchronous and should remain short; this project is not intended for
 * high-concurrency or large-result workloads.
 */
class SqliteDatabase implements DatabaseConnection {
    private readonly native: Database.Database;

    constructor(filename: string) {
        this.native = new Database(filename);
    }

    async get<T>(sql: string, params?: unknown): Promise<T | undefined> {
        const statement = this.native.prepare(sql) as unknown as StatementLike;
        return statement.get(...toParameters(params)) as T | undefined;
    }

    async all<T>(sql: string, params?: unknown): Promise<T> {
        const statement = this.native.prepare(sql) as unknown as StatementLike;
        return statement.all(...toParameters(params)) as T;
    }

    async run(sql: string, params?: unknown): Promise<{ changes: number }> {
        const statement = this.native.prepare(sql) as unknown as StatementLike;
        return statement.run(...toParameters(params));
    }

    async exec(sql: string): Promise<void> {
        this.native.exec(sql);
    }

    async close(): Promise<void> {
        this.native.close();
    }
}

export function createDatabase(filename: string): DatabaseConnection {
    return new SqliteDatabase(filename);
}

export const db = createDatabase(
    process.env.DATABASE_PATH ?? "./data/app.sqlite3"
);

// Enforce foreign keys so deleting a person also removes their pets.
await db.exec("PRAGMA foreign_keys = ON");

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

await db.exec("CREATE INDEX IF NOT EXISTS idx_pets_owner ON pets(owner_id)");

/**
 * Migrates the legacy animals table without silently discarding rows whose
 * owner no longer exists. On invalid legacy data the transaction is rolled
 * back and the original table is retained for manual repair.
 */
export async function migrateLegacyAnimals(
    database: DatabaseConnection = db
): Promise<void> {
    const legacyAnimals = await database.get(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'animals'"
    );

    if (!legacyAnimals) {
        return;
    }

    await database.exec("BEGIN IMMEDIATE");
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
        await database.exec("DROP TABLE animals");
        await database.exec("COMMIT");
    } catch (error) {
        await database.exec("ROLLBACK");
        throw error;
    }
}

await migrateLegacyAnimals();
