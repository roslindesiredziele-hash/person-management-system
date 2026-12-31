import { createHash } from "node:crypto";
import request from "supertest";
import { beforeAll, beforeEach, describe, it, expect } from "vitest";
import app from "../server.ts";
import { db } from "../db.ts";
import { authHeader } from "./helpers.ts";

let auth: { Cookie: string; "X-CSRF-Token": string };
let userId: number;

beforeAll(async () => {
    auth = await authHeader("notification_settings_user");
    const user = await db.get<{ id: number }>("SELECT id FROM users WHERE username = ?", "notification_settings_user");
    userId = user!.id;
});

beforeEach(async () => {
    await db.run("DELETE FROM rate_limit_buckets WHERE bucket_key LIKE 'notification-settings-write:%'");
    await db.run("DELETE FROM notification_settings WHERE user_id = ?", userId);
    await db.run("DELETE FROM email_outbox WHERE user_id = ?", userId);
    await db.run("DELETE FROM reminders WHERE user_id = ?", userId);
});

describe("notification settings and email verification", () => {
    it("returns safe defaults before settings are configured", async () => {
        const response = await request(app).get("/api/settings/notifications").set(auth);
        expect(response.status).toBe(200);
        expect(response.body).toMatchObject({
            email: null, emailVerifiedAt: null, daysBefore: [7, 1], timezone: "UTC", enabled: false
        });
    });

    it("validates settings and queues an email verification message", async () => {
        expect((await request(app).put("/api/settings/notifications").set(auth).send({
            email: "not-an-email", daysBefore: [7, 1], timezone: "UTC", enabled: true
        })).status).toBe(400);
        expect((await request(app).put("/api/settings/notifications").set(auth).send({
            email: "owner@example.test", daysBefore: [7, 7], timezone: "UTC", enabled: true
        })).status).toBe(400);
        expect((await request(app).put("/api/settings/notifications").set(auth).send({
            email: "owner@example.test", daysBefore: [7, 1], timezone: "Invalid/Zone", enabled: true
        })).status).toBe(400);

        const saved = await request(app).put("/api/settings/notifications").set(auth).send({
            email: "Owner@Example.test", daysBefore: [7, 1], timezone: "Europe/Warsaw", enabled: true
        });
        expect(saved.status).toBe(200);
        expect(saved.body).toMatchObject({
            email: "owner@example.test", emailVerifiedAt: null,
            daysBefore: [7, 1], timezone: "Europe/Warsaw",
            enabled: true, verificationRequired: true
        });
        const outbox = await db.get<{ body: string }>(
            "SELECT body FROM email_outbox WHERE user_id = ? AND requires_verified = 0",
            userId
        );
        expect(outbox?.body).toContain("verify your email address");
        expect(outbox?.body).toContain("token=");
    });

    it("requires an explicit POST after the email link is opened", async () => {
        await request(app).put("/api/settings/notifications").set(auth).send({
            email: "verify@example.test", daysBefore: [1], timezone: "UTC", enabled: true
        });
        const outbox = await db.get<{ body: string }>(
            "SELECT body FROM email_outbox WHERE user_id = ? AND requires_verified = 0",
            userId
        );
        const token = outbox?.body.match(/token=([A-Za-z0-9_-]{40,50})/)?.[1];
        expect(token).toBeTruthy();

        const opened = await request(app).get("/api/notifications/verify").query({ token });
        expect(opened.status).toBe(200);
        expect(opened.text).toContain("Confirm email address");
        const before = await db.get<{ email_verified_at: string | null }>(
            "SELECT email_verified_at FROM notification_settings WHERE user_id = ?", userId
        );
        expect(before?.email_verified_at).toBeNull();

        const confirmed = await request(app).post("/api/notifications/verify").type("form").send({ token });
        expect(confirmed.status).toBe(200);
        expect(confirmed.body.verified).toBe(true);
        const after = await db.get<{ email_verified_at: string | null }>(
            "SELECT email_verified_at FROM notification_settings WHERE user_id = ?", userId
        );
        expect(after?.email_verified_at).toBeTruthy();
    });

    it("rejects expired verification links", async () => {
        const token = "A".repeat(43);
        const hash = createHash("sha256").update(token).digest("hex");
        await db.run(
            `INSERT INTO notification_settings
             (user_id, email, verification_token_hash, verification_expires_at)
             VALUES (?, 'expired@example.test', ?, '2000-01-01T00:00:00.000Z')`,
            [userId, hash]
        );
        expect((await request(app).get("/api/notifications/verify").query({ token })).status).toBe(400);
    });

    it("resets verification and updates pending reminders when the address changes", async () => {
        await db.run(
            `INSERT INTO notification_settings (user_id, email, email_verified_at, days_before, timezone, enabled)
             VALUES (?, 'old@example.test', '2026-12-01T00:00:00.000Z', '[7,1]', 'UTC', 1)`,
            userId
        );
        await db.run(
            `INSERT INTO email_outbox
             (user_id, to_address, subject, body, requires_verified, idempotency_key)
             VALUES (?, 'old@example.test', 'Reminder', 'Body', 1, 'old-reminder')`,
            userId
        );
        const updated = await request(app).put("/api/settings/notifications").set(auth).send({
            email: "new@example.test", daysBefore: [7, 1], timezone: "UTC", enabled: true
        });
        expect(updated.status).toBe(200);
        expect(updated.body.emailVerifiedAt).toBeNull();
        const outbox = await db.get<{ to_address: string }>(
            "SELECT to_address FROM email_outbox WHERE idempotency_key = 'old-reminder'"
        );
        expect(outbox?.to_address).toBe("new@example.test");
    });

    it("rejects duplicate email addresses across accounts", async () => {
        const otherAuth = await authHeader("notification_duplicate_user");
        const first = await request(app).put("/api/settings/notifications").set(auth).send({
            email: "shared@example.test", daysBefore: [7], timezone: "UTC", enabled: true
        });
        expect(first.status).toBe(200);
        const second = await request(app).put("/api/settings/notifications").set(otherAuth).send({
            email: "SHARED@example.test", daysBefore: [7], timezone: "UTC", enabled: true
        });
        expect(second.status).toBe(409);
    });

    it("enforces CSRF on settings mutations", async () => {
        const response = await request(app).put("/api/settings/notifications").set("Cookie", auth.Cookie).send({
            email: "csrf@example.test", daysBefore: [7], timezone: "UTC", enabled: true
        });
        expect(response.status).toBe(403);
    });
});
