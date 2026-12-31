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


/**
 * Additive security schema migration. Existing rows deliberately retain NULL
 * created_by until the one-time administrator bootstrap assigns them.
 */
export async function migrateSecuritySchema(
    database: DatabaseConnection = db
): Promise<void> {
    const columns = async (table: string): Promise<Set<string>> => {
        const rows = await database.all<{ name: string }[]>(`PRAGMA table_info(${table})`);
        return new Set(rows.map((row) => row.name));
    };

    await database.exec("BEGIN IMMEDIATE");
    try {
        const userColumns = await columns("users");
        if (!userColumns.has("role")) {
            await database.exec("ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin'))");
        }
        if (!userColumns.has("token_version")) {
            await database.exec("ALTER TABLE users ADD COLUMN token_version INTEGER NOT NULL DEFAULT 0 CHECK (token_version >= 0)");
            // Invalidate pre-migration bearer tokens issued before token-version checks existed.
            await database.exec("UPDATE users SET token_version = 1");
        }
        if (!userColumns.has("mfa_secret_enc")) {
            await database.exec("ALTER TABLE users ADD COLUMN mfa_secret_enc TEXT");
        }
        if (!userColumns.has("mfa_enabled")) {
            await database.exec("ALTER TABLE users ADD COLUMN mfa_enabled INTEGER NOT NULL DEFAULT 0 CHECK (mfa_enabled IN (0, 1))");
        }
        if (!userColumns.has("mfa_recovery_hashes")) {
            await database.exec("ALTER TABLE users ADD COLUMN mfa_recovery_hashes TEXT");
        }
        if (!userColumns.has("mfa_last_counter")) {
            await database.exec("ALTER TABLE users ADD COLUMN mfa_last_counter INTEGER CHECK (mfa_last_counter IS NULL OR mfa_last_counter >= 0)");
        }

        const peopleColumns = await columns("people");
        if (!peopleColumns.has("created_by")) {
            await database.exec("ALTER TABLE people ADD COLUMN created_by INTEGER REFERENCES users(id) ON DELETE RESTRICT");
        }

        const petColumns = await columns("pets");
        if (!petColumns.has("created_by")) {
            await database.exec("ALTER TABLE pets ADD COLUMN created_by INTEGER REFERENCES users(id) ON DELETE RESTRICT");
        }

        await database.exec(`
            CREATE INDEX IF NOT EXISTS idx_people_created_by ON people(created_by);
            CREATE INDEX IF NOT EXISTS idx_pets_created_by ON pets(created_by);
            CREATE TABLE IF NOT EXISTS audit_log (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                actor_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
                action TEXT NOT NULL,
                entity_type TEXT NOT NULL,
                entity_id INTEGER,
                metadata_json TEXT NOT NULL DEFAULT '{}',
                ip_address TEXT,
                created_at TEXT NOT NULL DEFAULT (datetime('now'))
            );
            CREATE INDEX IF NOT EXISTS idx_audit_log_created_at ON audit_log(created_at);
            CREATE INDEX IF NOT EXISTS idx_audit_log_actor ON audit_log(actor_user_id, created_at);
            CREATE TABLE IF NOT EXISTS rate_limit_buckets (
                bucket_key TEXT PRIMARY KEY,
                window_start INTEGER NOT NULL,
                hit_count INTEGER NOT NULL CHECK (hit_count >= 0)
            );
            CREATE TABLE IF NOT EXISTS mfa_login_challenges (
                challenge_hash TEXT PRIMARY KEY,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                expires_at INTEGER NOT NULL,
                attempts INTEGER NOT NULL DEFAULT 0,
                consumed_at INTEGER
            );
            CREATE INDEX IF NOT EXISTS idx_mfa_challenges_expiry ON mfa_login_challenges(expires_at);
            CREATE INDEX IF NOT EXISTS idx_mfa_challenges_consumed_at ON mfa_login_challenges(consumed_at);
        `);
        await database.exec("COMMIT");
    } catch (error) {
        await database.exec("ROLLBACK");
        throw error;
    }
}

await migrateSecuritySchema();

/**
 * Additive pet-care schema migration. Legacy age and people.pet values are
 * intentionally retained: an integer age cannot be converted into an exact
 * birth date, and free-text pet descriptions cannot be safely classified.
 */
export async function migratePetCareSchema(
    database: DatabaseConnection = db
): Promise<void> {
    const petColumns = await database.all<{ name: string }[]>("PRAGMA table_info(pets)");
    const names = new Set(petColumns.map((column) => column.name));

    await database.exec("BEGIN IMMEDIATE");
    try {
        if (!names.has("birth_date")) {
            await database.exec("ALTER TABLE pets ADD COLUMN birth_date TEXT");
        }
        if (!names.has("birth_date_estimated")) {
            await database.exec("ALTER TABLE pets ADD COLUMN birth_date_estimated INTEGER NOT NULL DEFAULT 0 CHECK (birth_date_estimated IN (0, 1))");
        }
        if (!names.has("sex")) {
            await database.exec("ALTER TABLE pets ADD COLUMN sex TEXT NOT NULL DEFAULT 'unknown' CHECK (sex IN ('female', 'male', 'unknown'))");
        }
        if (!names.has("neutered")) {
            await database.exec("ALTER TABLE pets ADD COLUMN neutered INTEGER CHECK (neutered IS NULL OR neutered IN (0, 1))");
        }
        if (!names.has("microchip_number")) {
            await database.exec("ALTER TABLE pets ADD COLUMN microchip_number TEXT");
        }
        if (!names.has("colour")) {
            await database.exec("ALTER TABLE pets ADD COLUMN colour TEXT");
        }
        if (!names.has("status")) {
            await database.exec("ALTER TABLE pets ADD COLUMN status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'deceased', 'rehomed'))");
        }
        if (!names.has("notes")) {
            await database.exec("ALTER TABLE pets ADD COLUMN notes TEXT");
        }

        await database.exec(`
            CREATE UNIQUE INDEX IF NOT EXISTS idx_pets_account_microchip
                ON pets(created_by, microchip_number)
                WHERE microchip_number IS NOT NULL AND TRIM(microchip_number) <> '';
        `);

        await database.exec(`
            CREATE TABLE IF NOT EXISTS health_records (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                pet_id INTEGER NOT NULL REFERENCES pets(id) ON DELETE CASCADE,
                kind TEXT NOT NULL CHECK (kind IN (
                    'vaccination', 'deworming', 'flea_tick', 'medication',
                    'vet_visit', 'surgery', 'test', 'other'
                )),
                title TEXT NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 120),
                performed_on TEXT NOT NULL,
                next_due_on TEXT,
                repeat_every_days INTEGER CHECK (repeat_every_days IS NULL OR repeat_every_days BETWEEN 1 AND 36500),
                provider_id INTEGER REFERENCES people(id) ON DELETE SET NULL,
                batch_or_dose TEXT,
                cost_cents INTEGER CHECK (cost_cents IS NULL OR cost_cents >= 0),
                notes TEXT,
                created_by INTEGER NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
                created_at TEXT NOT NULL DEFAULT (datetime('now')),
                CHECK (next_due_on IS NULL OR next_due_on >= performed_on)
            );
            CREATE INDEX IF NOT EXISTS idx_health_records_pet_date
                ON health_records(pet_id, performed_on DESC);
            CREATE INDEX IF NOT EXISTS idx_health_records_due
                ON health_records(next_due_on) WHERE next_due_on IS NOT NULL;

            CREATE TABLE IF NOT EXISTS weights (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                pet_id INTEGER NOT NULL REFERENCES pets(id) ON DELETE CASCADE,
                measured_on TEXT NOT NULL,
                weight_grams INTEGER NOT NULL CHECK (weight_grams BETWEEN 1 AND 1000000000),
                created_by INTEGER NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
                created_at TEXT NOT NULL DEFAULT (datetime('now')),
                UNIQUE (pet_id, measured_on)
            );
            CREATE INDEX IF NOT EXISTS idx_weights_pet_date
                ON weights(pet_id, measured_on DESC);
        `);
        await database.exec("COMMIT");
    } catch (error) {
        await database.exec("ROLLBACK");
        throw error;
    }
}

await migratePetCareSchema();

/** Adds idempotent completion state used by the due-date dashboard. */
export async function migrateCareDashboardSchema(
    database: DatabaseConnection = db
): Promise<void> {
    const rows = await database.all<{ name: string }[]>("PRAGMA table_info(health_records)");
    const names = new Set(rows.map((row) => row.name));
    await database.exec("BEGIN IMMEDIATE");
    try {
        if (!names.has("completed_at")) {
            await database.exec("ALTER TABLE health_records ADD COLUMN completed_at TEXT");
        }
        if (!names.has("next_record_id")) {
            await database.exec("ALTER TABLE health_records ADD COLUMN next_record_id INTEGER REFERENCES health_records(id) ON DELETE SET NULL");
        }
        await database.exec("CREATE INDEX IF NOT EXISTS idx_health_records_completion ON health_records(completed_at, next_due_on)");
        await database.exec("COMMIT");
    } catch (error) {
        await database.exec("ROLLBACK");
        throw error;
    }
}

await migrateCareDashboardSchema();

/** Adds account privacy, expiring sharing and notification outbox tables. */
export async function migrateOperationsPrivacySchema(
    database: DatabaseConnection = db
): Promise<void> {
    await database.exec("BEGIN IMMEDIATE");
    try {
        await database.exec(`
            CREATE TABLE IF NOT EXISTS notification_settings (
                user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
                email TEXT NOT NULL,
                email_verified_at TEXT,
                verification_token_hash TEXT,
                verification_expires_at TEXT,
                days_before TEXT NOT NULL DEFAULT '[7,1]',
                timezone TEXT NOT NULL DEFAULT 'UTC',
                enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
                updated_at TEXT NOT NULL DEFAULT (datetime('now'))
            );

            CREATE UNIQUE INDEX IF NOT EXISTS idx_notification_settings_email
                ON notification_settings(email COLLATE NOCASE);

            CREATE TABLE IF NOT EXISTS reminders (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                pet_id INTEGER NOT NULL REFERENCES pets(id) ON DELETE CASCADE,
                health_record_id INTEGER NOT NULL REFERENCES health_records(id) ON DELETE CASCADE,
                due_on TEXT NOT NULL,
                remind_on TEXT NOT NULL,
                channel TEXT NOT NULL DEFAULT 'email' CHECK (channel = 'email'),
                status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'done', 'dismissed')),
                sent_at TEXT,
                created_at TEXT NOT NULL DEFAULT (datetime('now')),
                UNIQUE (health_record_id, due_on, remind_on, channel)
            );
            CREATE INDEX IF NOT EXISTS idx_reminders_user_status ON reminders(user_id, status, remind_on);

            CREATE TABLE IF NOT EXISTS email_outbox (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                to_address TEXT NOT NULL,
                subject TEXT NOT NULL,
                body TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sending', 'sent', 'failed')),
                attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
                next_attempt_at TEXT NOT NULL DEFAULT (datetime('now')),
                last_error TEXT,
                requires_verified INTEGER NOT NULL DEFAULT 1 CHECK (requires_verified IN (0, 1)),
                idempotency_key TEXT NOT NULL UNIQUE,
                created_at TEXT NOT NULL DEFAULT (datetime('now')),
                sent_at TEXT
            );
            CREATE INDEX IF NOT EXISTS idx_email_outbox_pending ON email_outbox(status, next_attempt_at);

            CREATE TABLE IF NOT EXISTS share_links (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                pet_id INTEGER NOT NULL REFERENCES pets(id) ON DELETE CASCADE,
                token_hash TEXT NOT NULL UNIQUE,
                scope TEXT NOT NULL DEFAULT 'summary' CHECK (scope = 'summary'),
                expires_at TEXT NOT NULL,
                revoked_at TEXT,
                created_by INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                last_used_at TEXT,
                created_at TEXT NOT NULL DEFAULT (datetime('now'))
            );
            CREATE INDEX IF NOT EXISTS idx_share_links_pet ON share_links(pet_id, created_by);
            CREATE INDEX IF NOT EXISTS idx_share_links_expiry ON share_links(expires_at);
        `);
        await database.exec("COMMIT");
    } catch (error) {
        await database.exec("ROLLBACK");
        throw error;
    }
}

await migrateOperationsPrivacySchema();

/** Adds expiring private iCalendar feed tokens. */
export async function migrateOptionalExpansionSchema(
    database: DatabaseConnection = db
): Promise<void> {
    await database.exec("BEGIN IMMEDIATE");
    try {
        await database.exec(`
            CREATE TABLE IF NOT EXISTS calendar_feeds (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                token_hash TEXT NOT NULL UNIQUE,
                expires_at TEXT NOT NULL,
                revoked_at TEXT,
                last_used_at TEXT,
                created_at TEXT NOT NULL DEFAULT (datetime('now'))
            );
            CREATE INDEX IF NOT EXISTS idx_calendar_feeds_user ON calendar_feeds(user_id, expires_at);
            CREATE INDEX IF NOT EXISTS idx_calendar_feeds_expiry ON calendar_feeds(expires_at);
        `);
        await database.exec("COMMIT");
    } catch (error) {
        await database.exec("ROLLBACK");
        throw error;
    }
}

await migrateOptionalExpansionSchema();






/** Private pet documents. File bytes live outside the public web root. */
export async function migratePrivateDocumentsSchema(database: DatabaseConnection = db): Promise<void> {
    await database.exec("BEGIN IMMEDIATE");
    try {
        await database.exec(`
            CREATE TABLE IF NOT EXISTS pet_documents (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                pet_id INTEGER NOT NULL REFERENCES pets(id) ON DELETE CASCADE,
                storage_key TEXT NOT NULL UNIQUE,
                original_name TEXT NOT NULL,
                media_type TEXT NOT NULL CHECK (media_type IN ('application/pdf', 'image/jpeg', 'image/png')),
                size_bytes INTEGER NOT NULL CHECK (size_bytes BETWEEN 1 AND 10485760),
                uploaded_by INTEGER NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
                created_at TEXT NOT NULL DEFAULT (datetime('now'))
            );
            CREATE INDEX IF NOT EXISTS idx_pet_documents_pet ON pet_documents(pet_id, created_at DESC);
        `);
        await database.exec("COMMIT");
    } catch (error) {
        await database.exec("ROLLBACK");
        throw error;
    }
}
await migratePrivateDocumentsSchema();

/** Household access and structured medication course schema. */
export async function migrateHouseholdMedicationSchema(database: DatabaseConnection = db): Promise<void> {
    await database.exec("BEGIN IMMEDIATE");
    try {
        await database.exec(`
            CREATE TABLE IF NOT EXISTS pet_household_members (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                pet_id INTEGER NOT NULL REFERENCES pets(id) ON DELETE CASCADE,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                role TEXT NOT NULL CHECK (role IN ('editor', 'viewer')),
                invited_by INTEGER NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
                created_at TEXT NOT NULL DEFAULT (datetime('now')),
                revoked_at TEXT,
                UNIQUE (pet_id, user_id)
            );
            CREATE INDEX IF NOT EXISTS idx_pet_household_active
                ON pet_household_members(pet_id, revoked_at, user_id);
            CREATE TABLE IF NOT EXISTS medication_courses (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                pet_id INTEGER NOT NULL REFERENCES pets(id) ON DELETE CASCADE,
                medication_name TEXT NOT NULL CHECK (length(trim(medication_name)) BETWEEN 1 AND 120),
                instructions TEXT,
                start_on TEXT NOT NULL,
                end_on TEXT,
                created_by INTEGER NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
                created_at TEXT NOT NULL DEFAULT (datetime('now')),
                CHECK (end_on IS NULL OR end_on >= start_on)
            );
            CREATE INDEX IF NOT EXISTS idx_medication_courses_pet
                ON medication_courses(pet_id, start_on DESC);
            CREATE TABLE IF NOT EXISTS medication_doses (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                course_id INTEGER NOT NULL REFERENCES medication_courses(id) ON DELETE CASCADE,
                scheduled_at TEXT NOT NULL,
                amount TEXT NOT NULL CHECK (length(trim(amount)) BETWEEN 1 AND 80),
                administered_at TEXT,
                notes TEXT,
                created_by INTEGER NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
                created_at TEXT NOT NULL DEFAULT (datetime('now')),
                UNIQUE (course_id, scheduled_at)
            );
            CREATE INDEX IF NOT EXISTS idx_medication_doses_course
                ON medication_doses(course_id, scheduled_at);
        `);
        await database.exec("COMMIT");
    } catch (error) {
        await database.exec("ROLLBACK");
        throw error;
    }
}
await migrateHouseholdMedicationSchema();
