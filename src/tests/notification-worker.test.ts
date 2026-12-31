import { afterEach, beforeAll, beforeEach, describe, it, expect, vi } from "vitest";
import { db } from "../db.ts";
import { authHeader } from "./helpers.ts";
import { cleanupExpiredOperationalData, generateDueReminders, processOutboxBatch } from "../notifications/worker.ts";

let userId: number;
let petId: number;

beforeAll(async () => {
    await authHeader("notification_worker_user");
    const user = await db.get<{ id: number }>("SELECT id FROM users WHERE username = ?", "notification_worker_user");
    userId = user!.id;
});

beforeEach(async () => {
    await db.run("DELETE FROM notification_settings WHERE user_id = ?", userId);
    await db.run("DELETE FROM reminders WHERE user_id = ?", userId);
    await db.run("DELETE FROM email_outbox WHERE user_id = ?", userId);
    await db.run("DELETE FROM people WHERE created_by = ?", userId);
    const person = await db.get<{ id: number }>(
        "INSERT INTO people (name, surname, age, created_by) VALUES ('Test', 'Owner', 30, ?) RETURNING id",
        userId
    );
    const pet = await db.get<{ id: number }>(
        "INSERT INTO pets (name, species, owner_id, created_by) VALUES ('Rex', 'dog', ?, ?) RETURNING id",
        [person!.id, userId]
    );
    petId = pet!.id;
});

afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
});

describe("notification reminder generation", () => {
    it("creates each configured reminder once for verified enabled accounts", async () => {
        await db.run(
            `INSERT INTO notification_settings (user_id, email, email_verified_at, days_before, timezone, enabled)
             VALUES (?, 'owner@example.test', '2026-12-01T00:00:00.000Z', '[7,1]', 'UTC', 1)`,
            userId
        );
        await db.run(
            `INSERT INTO health_records
             (pet_id, kind, title, performed_on, next_due_on, repeat_every_days, created_by)
             VALUES (?, 'vaccination', 'Annual vaccination', '2026-01-01', '2026-12-31', 365, ?)`,
            [petId, userId]
        );
        const now = new Date("2026-12-24T12:00:00.000Z");
        expect(await generateDueReminders(now)).toBe(1);
        expect(await generateDueReminders(now)).toBe(0);
        const reminders = await db.all<{ remind_on: string }[]>(
            "SELECT remind_on FROM reminders WHERE user_id = ? ORDER BY remind_on",
            userId
        );
        expect(reminders.map(item => item.remind_on)).toEqual(["2026-12-24"]);
        const outbox = await db.get<{ count: number }>(
            "SELECT COUNT(*) AS count FROM email_outbox WHERE user_id = ?",
            userId
        );
        expect(outbox?.count).toBe(1);
    });

    it("does not generate reminders before email verification", async () => {
        await db.run(
            `INSERT INTO notification_settings (user_id, email, email_verified_at, days_before, timezone, enabled)
             VALUES (?, 'owner@example.test', NULL, '[1]', 'UTC', 1)`,
            userId
        );
        await db.run(
            `INSERT INTO health_records (pet_id, kind, title, performed_on, next_due_on, created_by)
             VALUES (?, 'vaccination', 'Annual vaccination', '2026-01-01', '2026-12-31', ?)`,
            [petId, userId]
        );
        expect(await generateDueReminders(new Date("2026-12-30T12:00:00.000Z"))).toBe(0);
    });
});

describe("notification outbox delivery", () => {
    it("sends a queued email through the configured webhook and marks it sent", async () => {
        vi.stubEnv("EMAIL_WEBHOOK_URL", "https://mail.example.test/send");
        vi.stubEnv("EMAIL_WEBHOOK_TOKEN", "test-token");
        const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 202 });
        vi.stubGlobal("fetch", fetchMock);
        const inserted = await db.get<{ id: number }>(
            `INSERT INTO email_outbox
             (user_id, to_address, subject, body, requires_verified, idempotency_key)
             VALUES (?, 'owner@example.test', 'Test', 'Hello', 0, 'test-success') RETURNING id`,
            userId
        );
        expect(await processOutboxBatch(new Date(), 5)).toBe(1);
        expect(fetchMock).toHaveBeenCalledOnce();
        const init = fetchMock.mock.calls[0][1] as RequestInit;
        expect((init.headers as Record<string, string>)["Idempotency-Key"]).toBe("test-success");
        const row = await db.get<{ status: string; attempts: number }>(
            "SELECT status, attempts FROM email_outbox WHERE id = ?", inserted!.id
        );
        expect(row).toEqual({ status: "sent", attempts: 1 });
    });

    it("backs off after delivery failure and eventually marks exhausted messages failed", async () => {
        vi.stubEnv("EMAIL_WEBHOOK_URL", "https://mail.example.test/send");
        vi.stubEnv("EMAIL_WEBHOOK_TOKEN", "test-token");
        vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 503 }));
        const inserted = await db.get<{ id: number }>(
            `INSERT INTO email_outbox
             (user_id, to_address, subject, body, requires_verified, idempotency_key, attempts)
             VALUES (?, 'owner@example.test', 'Test', 'Hello', 0, 'test-failure', 7) RETURNING id`,
            userId
        );
        expect(await processOutboxBatch(new Date(), 1)).toBe(1);
        const row = await db.get<{ status: string; attempts: number; last_error: string }>(
            "SELECT status, attempts, last_error FROM email_outbox WHERE id = ?", inserted!.id
        );
        expect(row?.status).toBe("failed");
        expect(row?.attempts).toBe(8);
        expect(row?.last_error).toContain("503");
    });

    it("does not deliver reminder emails to unverified addresses", async () => {
        vi.stubEnv("EMAIL_WEBHOOK_URL", "https://mail.example.test/send");
        vi.stubEnv("EMAIL_WEBHOOK_TOKEN", "test-token");
        const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 202 });
        vi.stubGlobal("fetch", fetchMock);
        await db.run(
            `INSERT INTO notification_settings (user_id, email, email_verified_at, days_before, timezone, enabled)
             VALUES (?, 'owner@example.test', NULL, '[1]', 'UTC', 1)`,
            userId
        );
        await db.run(
            `INSERT INTO email_outbox
             (user_id, to_address, subject, body, requires_verified, idempotency_key)
             VALUES (?, 'owner@example.test', 'Reminder', 'Hello', 1, 'test-unverified')`,
            userId
        );
        expect(await processOutboxBatch(new Date(), 5)).toBe(0);
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it("cleans expired tokens, links, sent messages, reminders and audit events by retention policy", async () => {
        await db.run(
            `INSERT INTO notification_settings
             (user_id, email, verification_token_hash, verification_expires_at)
             VALUES (?, 'retention@example.test', ?, '2026-12-30T00:00:00.000Z')`,
            [userId, "a".repeat(64)]
        );
        await db.run(
            `INSERT INTO share_links (pet_id, token_hash, expires_at, created_by)
             VALUES (?, ?, '2026-11-01T00:00:00.000Z', ?)`,
            [petId, "b".repeat(64), userId]
        );
        await db.run(
            `INSERT INTO calendar_feeds (user_id, token_hash, expires_at)
             VALUES (?, ?, '2026-11-01T00:00:00.000Z')`,
            [userId, "c".repeat(64)]
        );
        await db.run(
            `INSERT INTO email_outbox
             (user_id, to_address, subject, body, status, requires_verified, idempotency_key, created_at)
             VALUES (?, 'retention@example.test', 'Old sent', 'Body', 'sent', 0, 'old-sent', '2026-09-01 00:00:00')`,
            userId
        );
        await db.run(
            `INSERT INTO email_outbox
             (user_id, to_address, subject, body, status, requires_verified, idempotency_key, created_at)
             VALUES (?, 'retention@example.test', 'Old pending', 'Body', 'pending', 0, 'old-pending', '2025-01-01 00:00:00')`,
            userId
        );
        const record = await db.get<{ id: number }>(
            `INSERT INTO health_records
             (pet_id, kind, title, performed_on, next_due_on, created_by)
             VALUES (?, 'other', 'Old reminder', '2025-01-01', '2025-02-01', ?) RETURNING id`,
            [petId, userId]
        );
        await db.run(
            `INSERT INTO reminders
             (user_id, pet_id, health_record_id, due_on, remind_on, status, created_at)
             VALUES (?, ?, ?, '2025-02-01', '2025-01-25', 'sent', '2025-12-30 00:00:00')`,
            [userId, petId, record!.id]
        );
        await db.run(
            `INSERT INTO audit_log (actor_user_id, action, entity_type, entity_id, metadata_json, created_at)
             VALUES (?, 'test.old_retention', 'user', ?, '{}', '2025-12-30 00:00:00')`,
            [userId, userId]
        );

        await cleanupExpiredOperationalData(new Date("2026-12-31T12:00:00.000Z"));
        const settings = await db.get<{ verification_token_hash: string | null }>(
            "SELECT verification_token_hash FROM notification_settings WHERE user_id = ?", userId
        );
        expect(settings?.verification_token_hash).toBeNull();
        expect(await db.get("SELECT id FROM share_links WHERE token_hash = ?", "b".repeat(64))).toBeUndefined();
        expect(await db.get("SELECT id FROM calendar_feeds WHERE token_hash = ?", "c".repeat(64))).toBeUndefined();
        expect(await db.get("SELECT id FROM email_outbox WHERE idempotency_key = 'old-sent'")).toBeUndefined();
        expect(await db.get("SELECT id FROM email_outbox WHERE idempotency_key = 'old-pending'")).toBeTruthy();
        expect(await db.get("SELECT id FROM reminders WHERE health_record_id = ?", record!.id)).toBeUndefined();
        expect(await db.get("SELECT id FROM audit_log WHERE action = 'test.old_retention'")).toBeUndefined();
    });

    it("requires HTTPS for production email webhook delivery", async () => {
        vi.stubEnv("NODE_ENV", "production");
        vi.stubEnv("EMAIL_WEBHOOK_URL", "http://mail.example.test/send");
        vi.stubEnv("EMAIL_WEBHOOK_TOKEN", "test-token");
        await expect(processOutboxBatch(new Date(), 5)).rejects.toThrow("must use HTTPS");
    });

    it("does not run without an email delivery provider configuration", async () => {
        expect(await processOutboxBatch(new Date(), 5)).toBe(0);
    });
});
