import { Router } from "express";
import type { Request, Response } from "express";
import { db } from "../db.ts";
import { requireAuth } from "../auth/middleware.ts";
import { rateLimit } from "../auth/rate-limit.ts";
import { verifyPassword } from "../auth/crypto.ts";
import { writeAuditLog } from "../security/audit.ts";
import { clearSessionCookies } from "../auth/session.ts";
import { removeStoredPetDocuments } from "./household-routes.ts";

export const accountRouter = Router();
accountRouter.use(requireAuth);

type SessionUser = { id: number; username: string; role: "user" | "admin" };

accountRouter.get("/export", rateLimit(10, 60 * 60 * 1000, "account-export"), async (_req: Request, res: Response) => {
    const user = res.locals.user as SessionUser;
    res.setHeader("Cache-Control", "no-store");
    const people = await db.all(
        "SELECT id, name, surname, age, pet FROM people WHERE created_by = ? ORDER BY id",
        user.id
    );
    const pets = await db.all(
        `SELECT id, name, species, breed, age, owner_id AS ownerId,
                birth_date AS birthDate, birth_date_estimated AS birthDateEstimated,
                sex, neutered, microchip_number AS microchipNumber, colour, status, notes
         FROM pets WHERE created_by = ? ORDER BY id`,
        user.id
    );
    const healthRecords = await db.all(
        `SELECT record.id, record.pet_id AS petId, record.kind, record.title,
                record.performed_on AS performedOn, record.next_due_on AS nextDueOn,
                record.repeat_every_days AS repeatEveryDays, record.provider_id AS providerId,
                record.batch_or_dose AS batchOrDose, record.cost_cents AS costCents,
                record.notes, record.completed_at AS completedAt,
                record.created_at AS createdAt
         FROM health_records AS record
         JOIN pets AS pet ON pet.id = record.pet_id
         WHERE pet.created_by = ? ORDER BY record.id`,
        user.id
    );
    const weights = await db.all(
        `SELECT weight.id, weight.pet_id AS petId, weight.measured_on AS measuredOn,
                weight.weight_grams AS weightGrams, weight.created_at AS createdAt
         FROM weights AS weight JOIN pets AS pet ON pet.id = weight.pet_id
         WHERE pet.created_by = ? ORDER BY weight.id`,
        user.id
    );
    const notifications = await db.get(
        `SELECT email, email_verified_at AS emailVerifiedAt, days_before AS daysBefore,
                timezone, enabled, updated_at AS updatedAt
         FROM notification_settings WHERE user_id = ?`,
        user.id
    );
    const shareLinks = await db.all(
        `SELECT id, pet_id AS petId, scope, expires_at AS expiresAt,
                revoked_at AS revokedAt, last_used_at AS lastUsedAt, created_at AS createdAt
         FROM share_links WHERE created_by = ? ORDER BY id`,
        user.id
    );
    const reminders = await db.all(
        `SELECT id, pet_id AS petId, health_record_id AS healthRecordId,
                due_on AS dueOn, remind_on AS remindOn, channel, status, sent_at AS sentAt
         FROM reminders WHERE user_id = ? ORDER BY id`,
        user.id
    );
    const calendarFeeds = await db.all(
        `SELECT id, expires_at AS expiresAt, revoked_at AS revokedAt,
                last_used_at AS lastUsedAt, created_at AS createdAt
         FROM calendar_feeds WHERE user_id = ? ORDER BY id`,
        user.id
    );
    const auditEvents = await db.all(
        `SELECT action, entity_type AS entityType, entity_id AS entityId,
                metadata_json AS metadata, created_at AS createdAt
         FROM audit_log WHERE actor_user_id = ? ORDER BY id`,
        user.id
    );

    res.setHeader("Content-Disposition", 'attachment; filename="account-export.json"');
    res.json({
        schemaVersion: 1,
        exportedAt: new Date().toISOString(),
        account: { username: user.username },
        people,
        pets,
        healthRecords,
        weights,
        notifications,
        shareLinks,
        reminders,
        calendarFeeds,
        auditEvents,
    });
});

accountRouter.delete("/", rateLimit(5, 60 * 60 * 1000, "account-delete"), async (req: Request, res: Response) => {
    const user = res.locals.user as SessionUser;
    const password = req.body?.password;
    if (typeof password !== "string" || password.length < 1 || password.length > 128) {
        res.status(400).json({ error: "Current password is required" });
        return;
    }
    const account = await db.get<{ password_hash: string; role: "user" | "admin"; mfa_enabled: number }>(
        "SELECT password_hash, role, mfa_enabled FROM users WHERE id = ?", user.id
    );
    if (!account || !await verifyPassword(password, account.password_hash)) {
        res.status(401).json({ error: "Current password is incorrect" });
        return;
    }
    let transactionOpen = false;
    let documentKeys: string[] = [];
    try {
        await db.exec("BEGIN IMMEDIATE");
        transactionOpen = true;
        const currentAccount = await db.get<{ role: "user" | "admin"; mfa_enabled: number }>(
            "SELECT role, mfa_enabled FROM users WHERE id = ?", user.id
        );
        if (!currentAccount) {
            await db.exec("ROLLBACK");
            transactionOpen = false;
            res.status(404).json({ error: "Account not found" });
            return;
        }
        if (currentAccount.role === "admin" && currentAccount.mfa_enabled !== 1) {
            await db.exec("ROLLBACK");
            transactionOpen = false;
            res.status(403).json({ error: "Enable MFA before deleting an administrator account" });
            return;
        }
        if (currentAccount.role === "admin") {
            const admins = await db.get<{ count: number }>("SELECT COUNT(*) AS count FROM users WHERE role = 'admin'");
            if ((admins?.count ?? 0) <= 1) {
                await db.exec("ROLLBACK");
                transactionOpen = false;
                res.status(409).json({ error: "The last administrator account cannot be deleted" });
                return;
            }
        }
        await db.run("DELETE FROM health_records WHERE created_by = ?", user.id);
        await db.run("DELETE FROM weights WHERE created_by = ?", user.id);
        await db.run("DELETE FROM share_links WHERE created_by = ?", user.id);
        await db.run("DELETE FROM reminders WHERE user_id = ?", user.id);
        await db.run("DELETE FROM email_outbox WHERE user_id = ?", user.id);
        await db.run("DELETE FROM notification_settings WHERE user_id = ?", user.id);
        const linkedForeignPets = await db.get<{ count: number }>(
            `SELECT COUNT(*) AS count
             FROM pets
             JOIN people ON people.id = pets.owner_id
             WHERE people.created_by = ? AND pets.created_by <> ?`,
            [user.id, user.id]
        );
        if ((linkedForeignPets?.count ?? 0) > 0) {
            await db.exec("ROLLBACK");
            transactionOpen = false;
            res.status(409).json({
                error: "Account cannot be deleted while its people records are linked to pets owned by another account"
            });
            return;
        }
        const documents = await db.all<{ storage_key: string }[]>(
            "SELECT d.storage_key FROM pet_documents d JOIN pets p ON p.id = d.pet_id WHERE p.created_by = ?",
            user.id
        );
        documentKeys = documents.map(document => document.storage_key);
        await db.run("DELETE FROM pets WHERE created_by = ?", user.id);
        await db.run("DELETE FROM people WHERE created_by = ?", user.id);
        // Remove account-linked identifiers from historical audit events before deleting the user.
        await db.run(
            `UPDATE audit_log
             SET actor_user_id = NULL, entity_id = NULL, ip_address = NULL, metadata_json = '{}'
             WHERE actor_user_id = ? OR (entity_type = 'user' AND entity_id = ?)`,
            [user.id, user.id]
        );
        const deleted = await db.run("DELETE FROM users WHERE id = ?", user.id);
        if (deleted.changes !== 1) throw new Error("Account deletion did not remove exactly one user");
        // Keep an anonymous deletion event without retaining the deleted account ID or request IP.
        await writeAuditLog(null, "privacy.account_deleted", "user", null, {}, null);
        await db.exec("COMMIT");
        transactionOpen = false;
        await removeStoredPetDocuments(documentKeys).catch(error => console.error("Account document cleanup failed", error));
        clearSessionCookies(res);
        res.status(204).end();
    } catch (error) {
        if (transactionOpen) await db.exec("ROLLBACK");
        throw error;
    }
});
