import { createHash, randomBytes } from "node:crypto";
import { Router } from "express";
import type { Request, Response } from "express";
import { db } from "../db.ts";
import { requireAuth } from "../auth/middleware.ts";
import { rateLimit } from "../auth/rate-limit.ts";
import { writeAuditLog } from "../security/audit.ts";

export const notificationRouter = Router();
notificationRouter.use(requireAuth);
const settingsWriteLimiter = rateLimit(5, 15 * 60 * 1000, "notification-settings-write");

export const notificationPublicRouter = Router();
notificationPublicRouter.use(rateLimit(20, 15 * 60 * 1000, "email-verification"));

type SessionUser = { id: number };

function tokenHash(token: string): string {
    return createHash("sha256").update(token).digest("hex");
}

function makeVerificationUrl(token: string): string {
    const origin = new URL(
        process.env.APP_PUBLIC_URL ?? process.env.APP_ORIGIN ?? "http://localhost:4200"
    );
    const localDevelopment = process.env.NODE_ENV !== "production" &&
        ["localhost", "127.0.0.1", "::1"].includes(origin.hostname);
    if ((origin.protocol !== "https:" && !localDevelopment) ||
        origin.username || origin.password || origin.search || origin.hash) {
        throw new Error("APP_PUBLIC_URL must be a trusted HTTPS origin in production");
    }
    const url = new URL("/api/notifications/verify", origin);
    url.searchParams.set("token", token);
    return url.toString();
}

function validTimezone(value: unknown): value is string {
    if (typeof value !== "string" || value.length < 1 || value.length > 64) return false;
    try {
        new Intl.DateTimeFormat("en", { timeZone: value }).format(new Date());
        return true;
    } catch {
        return false;
    }
}

function parseDaysBefore(value: unknown): number[] | null {
    if (!Array.isArray(value) || value.length < 1 || value.length > 5) return null;
    if (!value.every((day) => typeof day === "number" && Number.isSafeInteger(day) && day >= 1 && day <= 90)) {
        return null;
    }
    const unique = [...new Set(value as number[])].sort((a, b) => b - a);
    return unique.length === value.length ? unique : null;
}

notificationRouter.get("/", async (_req: Request, res: Response) => {
    const user = res.locals.user as SessionUser;
    const settings = await db.get<{
        email: string;
        email_verified_at: string | null;
        days_before: string;
        timezone: string;
        enabled: number;
        updated_at: string;
    }>(
        "SELECT email, email_verified_at, days_before, timezone, enabled, updated_at FROM notification_settings WHERE user_id = ?",
        user.id
    );
    if (!settings) {
        res.json({ email: null, emailVerifiedAt: null, daysBefore: [7, 1], timezone: "UTC", enabled: false });
        return;
    }
    let daysBefore: number[] = [7, 1];
    try {
        const parsed: unknown = JSON.parse(settings.days_before);
        if (Array.isArray(parsed) && parsed.every((day) => Number.isSafeInteger(day))) {
            daysBefore = parsed as number[];
        }
    } catch { /* use safe defaults for corrupted legacy settings */ }
    res.json({
        email: settings.email,
        emailVerifiedAt: settings.email_verified_at,
        daysBefore,
        timezone: settings.timezone,
        enabled: settings.enabled === 1,
        updatedAt: settings.updated_at,
    });
});

notificationRouter.put("/", settingsWriteLimiter, async (req: Request, res: Response) => {
    const user = res.locals.user as SessionUser;
    const email = req.body?.email;
    const daysBefore = parseDaysBefore(req.body?.daysBefore);
    const timezone = req.body?.timezone;
    const enabled = req.body?.enabled;
    if (typeof email !== "string" || email.length > 254 ||
        !/^[^\s@\r\n]+@[^\s@\r\n]+\.[^\s@\r\n]+$/.test(email.trim())) {
        res.status(400).json({ error: "A valid email address is required" });
        return;
    }
    if (!daysBefore) { res.status(400).json({ error: "daysBefore must contain 1–5 unique integers from 1 to 90" }); return; }
    if (!validTimezone(timezone)) { res.status(400).json({ error: "A valid IANA timezone is required" }); return; }
    if (typeof enabled !== "boolean") { res.status(400).json({ error: "enabled must be a boolean" }); return; }

    const normalizedEmail = email.trim().toLowerCase();
    const existing = await db.get<{
        email: string;
        email_verified_at: string | null;
        verification_token_hash: string | null;
        verification_expires_at: string | null;
    }>(
        "SELECT email, email_verified_at, verification_token_hash, verification_expires_at FROM notification_settings WHERE user_id = ?",
        user.id
    );
    const emailChanged = existing?.email !== normalizedEmail;
    const issueVerification = emailChanged || !existing?.email_verified_at;
    const verificationToken = issueVerification ? randomBytes(32).toString("base64url") : null;
    const verificationHash = issueVerification ? tokenHash(verificationToken!) : existing?.verification_token_hash ?? null;
    const verificationExpiry = issueVerification
        ? new Date(Date.now() + 30 * 60 * 1000).toISOString()
        : existing?.verification_expires_at ?? null;
    const verifiedAt = emailChanged ? null : existing?.email_verified_at ?? null;

    try {
        await db.run(
        `INSERT INTO notification_settings
            (user_id, email, email_verified_at, verification_token_hash, verification_expires_at,
             days_before, timezone, enabled, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
         ON CONFLICT(user_id) DO UPDATE SET
            email = excluded.email,
            email_verified_at = excluded.email_verified_at,
            verification_token_hash = excluded.verification_token_hash,
            verification_expires_at = excluded.verification_expires_at,
            days_before = excluded.days_before,
            timezone = excluded.timezone,
            enabled = excluded.enabled,
            updated_at = datetime('now')`,
        [user.id, normalizedEmail, verifiedAt, verificationHash, verificationExpiry,
         JSON.stringify(daysBefore), timezone, enabled ? 1 : 0]
        );
    } catch (error) {
        if (error instanceof Error && /idx_notification_settings_email|UNIQUE constraint failed: notification_settings.email/.test(error.message)) {
            res.status(409).json({ error: "That email address is already associated with another account" });
            return;
        }
        throw error;
    }

    if (emailChanged) {
        await db.run(
            "UPDATE email_outbox SET to_address = ?, status = 'pending', attempts = 0, next_attempt_at = datetime('now'), last_error = NULL WHERE user_id = ? AND requires_verified = 1 AND status IN ('pending', 'failed')",
            [normalizedEmail, user.id]
        );
    }
    if (issueVerification) {
        await db.run(
            "UPDATE email_outbox SET status = 'failed', last_error = 'verification address refreshed' WHERE user_id = ? AND requires_verified = 0 AND status IN ('pending', 'failed')",
            user.id
        );
    }

    if (verificationToken) {
        const verificationUrl = makeVerificationUrl(verificationToken!);
        await db.run(
            `INSERT OR IGNORE INTO email_outbox
                (user_id, to_address, subject, body, requires_verified, idempotency_key)
             VALUES (?, ?, ?, ?, 0, ?)`,
            [user.id, normalizedEmail, "Verify your email address",
             `Open this link to verify your email address. It expires in 30 minutes: ${verificationUrl}`,
             `email-verification:${user.id}:${verificationHash}`]
        );
    }

    await writeAuditLog(user.id, "privacy.notification_settings_updated", "user", user.id,
        { emailChanged, enabled }, req.ip ?? null);
    res.json({
        email: normalizedEmail,
        emailVerifiedAt: verifiedAt,
        daysBefore,
        timezone,
        enabled,
        verificationRequired: issueVerification,
    });
});

notificationPublicRouter.get("/verify", async (req: Request, res: Response) => {
    const token = req.query.token;
    if (typeof token !== "string" || !/^[A-Za-z0-9_-]{40,50}$/.test(token)) {
        res.status(400).json({ error: "Invalid or expired verification link" });
        return;
    }
    const settings = await db.get<{ user_id: number }>(
        `SELECT user_id FROM notification_settings
         WHERE verification_token_hash = ? AND verification_expires_at > ?`,
        [tokenHash(token), new Date().toISOString()]
    );
    if (!settings) {
        res.status(400).json({ error: "Invalid or expired verification link" });
        return;
    }
    // A GET only displays a confirmation form; link scanners must not verify an address.
    res.setHeader("Cache-Control", "no-store");
    res.type("html").send(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Verify email address</title></head><body>
<main><h1>Verify email address</h1>
<p>Confirm that you control this email address.</p>
<form method="post" action="/api/notifications/verify">
<input type="hidden" name="token" value="${token}">
<button type="submit">Confirm email address</button>
</form></main></body></html>`);
});

notificationPublicRouter.post("/verify", async (req: Request, res: Response) => {
    const token = req.body?.token;
    if (typeof token !== "string" || !/^[A-Za-z0-9_-]{40,50}$/.test(token)) {
        res.status(400).json({ error: "Invalid or expired verification link" });
        return;
    }
    const now = new Date().toISOString();
    const settings = await db.get<{ user_id: number }>(
        `SELECT user_id FROM notification_settings
         WHERE verification_token_hash = ? AND verification_expires_at > ?`,
        [tokenHash(token), now]
    );
    if (!settings) {
        res.status(400).json({ error: "Invalid or expired verification link" });
        return;
    }
    const verifiedAt = new Date().toISOString();
    const result = await db.run(
        `UPDATE notification_settings
         SET email_verified_at = ?, verification_token_hash = NULL,
             verification_expires_at = NULL, updated_at = datetime('now')
         WHERE user_id = ? AND verification_token_hash = ? AND verification_expires_at > ?`,
        [verifiedAt, settings.user_id, tokenHash(token), now]
    );
    if (result.changes !== 1) {
        res.status(400).json({ error: "Invalid or expired verification link" });
        return;
    }
    await writeAuditLog(settings.user_id, "privacy.email_verified", "user", settings.user_id, {}, req.ip ?? null);
    res.json({ verified: true, emailVerifiedAt: verifiedAt });
});
