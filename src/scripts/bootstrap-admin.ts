import { db } from "../db.ts";
import { hashPassword, verifyPassword } from "../auth/crypto.ts";

/**
 * One-time bootstrap for an existing or empty database.
 *
 * Supply BOOTSTRAP_ADMIN_USERNAME and BOOTSTRAP_ADMIN_PASSWORD only in the
 * one-off process environment. Never commit them or place them in source
 * control. Existing accounts must prove knowledge of their current password
 * before being promoted.
 */
const username = process.env.BOOTSTRAP_ADMIN_USERNAME;
const password = process.env.BOOTSTRAP_ADMIN_PASSWORD;

if (!username || !/^[A-Za-z0-9_.-]{3,32}$/.test(username)) {
    throw new Error("Set a valid BOOTSTRAP_ADMIN_USERNAME (3-32 permitted characters)");
}
if (!password || password.length < 14 || password.length > 128) {
    throw new Error("Set BOOTSTRAP_ADMIN_PASSWORD to a 14-128 character password");
}

const existingAdmin = await db.get<{ id: number }>(
    "SELECT id FROM users WHERE role = 'admin' LIMIT 1"
);
if (existingAdmin) {
    throw new Error("An administrator already exists; bootstrap is one-time and will not replace it");
}

const existingUser = await db.get<{ id: number; password_hash: string }>(
    "SELECT id, password_hash FROM users WHERE username = ? COLLATE NOCASE",
    username
);

if (existingUser && !(await verifyPassword(password, existingUser.password_hash))) {
    throw new Error("The supplied password does not match the existing account; no changes made");
}

await db.exec("BEGIN IMMEDIATE");
try {
    const racedAdmin = await db.get<{ id: number }>(
        "SELECT id FROM users WHERE role = 'admin' LIMIT 1"
    );
    if (racedAdmin) {
        throw new Error("An administrator was created by another bootstrap process; no changes made");
    }

    let adminId: number;
    if (existingUser) {
        adminId = existingUser.id;
        await db.run(
            "UPDATE users SET role = 'admin', token_version = token_version + 1 WHERE id = ?",
            adminId
        );
    } else {
        const created = await db.get<{ id: number }>(
            "INSERT INTO users (username, password_hash, role) VALUES (?, ?, 'admin') RETURNING id",
            [username, await hashPassword(password)]
        );
        adminId = created!.id;
    }

    // Historical records belong to the initial administrator. Pet owner_id
    // remains the person relationship and is intentionally not changed.
    await db.run("UPDATE people SET created_by = ? WHERE created_by IS NULL", adminId);
    await db.run("UPDATE pets SET created_by = ? WHERE created_by IS NULL", adminId);
    await db.exec(`
        CREATE TRIGGER IF NOT EXISTS people_created_by_required_insert
        BEFORE INSERT ON people WHEN NEW.created_by IS NULL
        BEGIN SELECT RAISE(ABORT, 'people.created_by is required'); END;
        CREATE TRIGGER IF NOT EXISTS people_created_by_required_update
        BEFORE UPDATE OF created_by ON people WHEN NEW.created_by IS NULL
        BEGIN SELECT RAISE(ABORT, 'people.created_by is required'); END;
        CREATE TRIGGER IF NOT EXISTS pets_created_by_required_insert
        BEFORE INSERT ON pets WHEN NEW.created_by IS NULL
        BEGIN SELECT RAISE(ABORT, 'pets.created_by is required'); END;
        CREATE TRIGGER IF NOT EXISTS pets_created_by_required_update
        BEFORE UPDATE OF created_by ON pets WHEN NEW.created_by IS NULL
        BEGIN SELECT RAISE(ABORT, 'pets.created_by is required'); END;
    `);
    await db.run(
        "INSERT INTO audit_log (actor_user_id, action, entity_type, entity_id, metadata_json) VALUES (?, 'security.bootstrap', 'user', ?, ?)",
        [adminId, adminId, JSON.stringify({ assignedHistoricalRecords: true })]
    );
    await db.exec("COMMIT");
    process.stdout.write("Administrator bootstrap completed. Remove the bootstrap environment variables now.\\n");
} catch (error) {
    await db.exec("ROLLBACK");
    throw error;
} finally {
    await db.close();
}
