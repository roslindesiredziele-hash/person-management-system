import { createHash, randomBytes } from "node:crypto";
import { Router } from "express";
import type { Request, Response } from "express";
import { db } from "../db.ts";
import { requireAuth } from "../auth/middleware.ts";
import { rateLimit } from "../auth/rate-limit.ts";
import { addCalendarDays } from "../care/dashboard.ts";
import { parseId } from "../query.ts";
import { writeAuditLog } from "../security/audit.ts";

export const calendarRouter = Router();
calendarRouter.use(requireAuth);

export const publicCalendarRouter = Router();
publicCalendarRouter.use(rateLimit(60, 15 * 60 * 1000, "public-calendar"));

type SessionUser = { id: number };

function tokenHash(token: string): string {
    return createHash("sha256").update(token).digest("hex");
}

function publicUrl(path: string): string {
    const origin = new URL(
        process.env.APP_PUBLIC_URL ?? process.env.APP_ORIGIN ?? "http://localhost:4200"
    );
    const localDevelopment = process.env.NODE_ENV !== "production" &&
        ["localhost", "127.0.0.1", "::1"].includes(origin.hostname);
    if ((origin.protocol !== "https:" && !localDevelopment) ||
        origin.username || origin.password || origin.search || origin.hash) {
        throw new Error("APP_PUBLIC_URL must be a trusted HTTPS origin in production");
    }
    return new URL(path, origin).toString();
}

export function escapeIcsText(value: string): string {
    return value
        .replace(/\\/g, "\\\\")
        .replace(/\r\n|\r|\n/g, "\\n")
        .replace(/[\u0000-\u001F\u007F-\u009F]/g, " ")
        .replace(/,/g, "\\,")
        .replace(/;/g, "\\;");
}

/** Fold content lines to the RFC 5545 75-octet limit without splitting Unicode code points. */
export function foldIcsLine(line: string): string {
    const encoder = new TextEncoder();
    const parts: string[] = [];
    let current = "";
    let bytes = 0;
    for (const character of line) {
        const length = encoder.encode(character).length;
        if (bytes + length > 75 && current) {
            parts.push(current);
            current = ` ${character}`;
            bytes = 1 + length;
        } else {
            current += character;
            bytes += length;
        }
    }
    parts.push(current);
    return parts.join("\r\n");
}

function icsTimestamp(date: Date): string {
    return date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
}

calendarRouter.get("/", async (_req: Request, res: Response) => {
    const user = res.locals.user as SessionUser;
    const feeds = await db.all(
        `SELECT id, expires_at AS expiresAt, revoked_at AS revokedAt,
                last_used_at AS lastUsedAt, created_at AS createdAt
         FROM calendar_feeds WHERE user_id = ? ORDER BY id DESC`,
        user.id
    );
    res.json(feeds);
});

calendarRouter.post("/", rateLimit(10, 60 * 60 * 1000, "calendar-feed-create"), async (req: Request, res: Response) => {
    const user = res.locals.user as SessionUser;
    const rawDays = req.body?.expiresInDays;
    const days = rawDays === undefined ? 30 : rawDays;
    if (typeof days !== "number" || !Number.isSafeInteger(days) || days < 1 || days > 90) {
        res.status(400).json({ error: "expiresInDays must be an integer from 1 to 90" });
        return;
    }
    const token = randomBytes(32).toString("base64url");
    const expiresAt = new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
    const path = `/api/calendar/${token}.ics`;
    const url = publicUrl(path);
    let inserted: { id: number } | undefined;
    await db.exec("BEGIN IMMEDIATE");
    try {
        inserted = await db.get<{ id: number }>(
            "INSERT INTO calendar_feeds (user_id, token_hash, expires_at) VALUES (?, ?, ?) RETURNING id",
            [user.id, tokenHash(token), expiresAt]
        );
        if (!inserted) throw new Error("Calendar feed insert did not return an id");
        await writeAuditLog(user.id, "privacy.calendar_feed_created", "calendar_feed", inserted.id,
            { expiresInDays: days }, req.ip ?? null);
        await db.exec("COMMIT");
    } catch (error) {
        await db.exec("ROLLBACK");
        throw error;
    }
    res.status(201).json({
        id: inserted.id,
        expiresAt,
        path,
        url,
        token,
    });
});

calendarRouter.delete("/:id", async (req: Request, res: Response) => {
    const id = parseId(req.params.id);
    if (id === null) { res.status(400).json({ error: "wrong feed id" }); return; }
    const user = res.locals.user as SessionUser;
    await db.exec("BEGIN IMMEDIATE");
    try {
        const result = await db.run(
            "UPDATE calendar_feeds SET revoked_at = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL",
            [new Date().toISOString(), id, user.id]
        );
        if (result.changes !== 1) {
            await db.exec("ROLLBACK");
            res.status(404).json({ error: "Calendar feed not found" });
            return;
        }
        await writeAuditLog(user.id, "privacy.calendar_feed_revoked", "calendar_feed", id, {}, req.ip ?? null);
        await db.exec("COMMIT");
    } catch (error) {
        await db.exec("ROLLBACK");
        throw error;
    }
    res.status(204).end();
});

// A feed URL is a bearer capability; the token is never echoed in logs or response metadata.
publicCalendarRouter.get("/:token.ics", async (req: Request, res: Response) => {
    const token = req.params.token;
    if (typeof token !== "string" || !/^[A-Za-z0-9_-]{40,50}$/.test(token)) {
        res.status(404).json({ error: "Calendar feed not found" });
        return;
    }
    const feed = await db.get<{ id: number; user_id: number; expires_at: string }>(
        `SELECT id, user_id, expires_at FROM calendar_feeds
         WHERE token_hash = ? AND revoked_at IS NULL AND expires_at > ?`,
        [tokenHash(token), new Date().toISOString()]
    );
    if (!feed) { res.status(404).json({ error: "Calendar feed not found" }); return; }

    // Care due dates are date-only values; do not shift them through a local timezone.
    const today = new Date().toISOString().slice(0, 10);
    const through = addCalendarDays(today, 365);
    const records = await db.all<{
        id: number; title: string; kind: string; dueOn: string; petName: string;
    }[]>(
        `SELECT record.id, record.title, record.kind,
                record.next_due_on AS dueOn, pet.name AS petName
         FROM health_records AS record
         JOIN pets AS pet ON pet.id = record.pet_id
         WHERE pet.created_by = ? AND record.completed_at IS NULL
           AND record.next_due_on IS NOT NULL
           AND record.next_due_on >= ? AND record.next_due_on <= ?
         ORDER BY record.next_due_on ASC, record.id ASC`,
        [feed.user_id, today, through]
    );

    const stamp = icsTimestamp(new Date());
    const lines = [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        "PRODID:-//Person Management System//Pet Care Calendar//EN",
        "CALSCALE:GREGORIAN",
        "METHOD:PUBLISH",
        "X-WR-CALNAME:Pet care reminders",
    ];
    for (const record of records) {
        lines.push(
            "BEGIN:VEVENT",
            `UID:care-${record.id}-${record.dueOn}@person-management-system`,
            `DTSTAMP:${stamp}`,
            `DTSTART;VALUE=DATE:${record.dueOn.replace(/-/g, "")}`,
            `DTEND;VALUE=DATE:${addCalendarDays(record.dueOn, 1).replace(/-/g, "")}`,
            `SUMMARY:${escapeIcsText(`${record.petName}: ${record.title}`)}`,
            `DESCRIPTION:${escapeIcsText(`Owner-entered care due date (${record.kind}).`)}`,
            "STATUS:CONFIRMED",
            "END:VEVENT",
        );
    }
    lines.push("END:VCALENDAR");
    const calendar = lines.map(foldIcsLine).join("\r\n") + "\r\n";

    await db.run("UPDATE calendar_feeds SET last_used_at = ? WHERE id = ?", [new Date().toISOString(), feed.id]);
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Content-Type", "text/calendar; charset=utf-8");
    res.setHeader("Content-Disposition", 'attachment; filename="pet-care.ics"');
    res.send(calendar);
});
