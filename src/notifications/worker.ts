import { db } from "../db.ts";
import { addCalendarDays } from "../care/dashboard.ts";

type ReminderSettings = {
    user_id: number;
    email: string;
    days_before: string;
    timezone: string;
};

function localDate(now: Date, timezone: string): string {
    const parts = new Intl.DateTimeFormat("en-CA", {
        timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit"
    }).formatToParts(now);
    const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
    return `${get("year")}-${get("month")}-${get("day")}`;
}

function subtractDays(dateOnly: string, days: number): string {
    const date = new Date(`${dateOnly}T00:00:00.000Z`);
    date.setUTCDate(date.getUTCDate() - days);
    return date.toISOString().slice(0, 10);
}

function parseReminderDays(raw: string): number[] {
    try {
        const value: unknown = JSON.parse(raw);
        if (Array.isArray(value) && value.length <= 5 &&
            value.every((day) => Number.isSafeInteger(day) && day >= 1 && day <= 90)) {
            return [...new Set(value as number[])];
        }
    } catch { /* ignore corrupt preference data */ }
    return [];
}

export async function generateDueReminders(now = new Date()): Promise<number> {
    const settings = await db.all<ReminderSettings[]>(
        `SELECT user_id, email, days_before, timezone FROM notification_settings
         WHERE enabled = 1 AND email_verified_at IS NOT NULL`
    );
    let created = 0;
    for (const setting of settings) {
        const today = localDate(now, setting.timezone);
        const daysBefore = parseReminderDays(setting.days_before);
        if (daysBefore.length === 0) continue;
        const records = await db.all<{
            id: number; petId: number; petName: string; title: string; dueOn: string;
        }[]>(
            `SELECT record.id, record.pet_id AS petId, pet.name AS petName,
                    record.title, record.next_due_on AS dueOn
             FROM health_records AS record
             JOIN pets AS pet ON pet.id = record.pet_id
             WHERE pet.created_by = ? AND record.completed_at IS NULL
               AND record.next_due_on IS NOT NULL AND record.next_due_on >= ?`,
            [setting.user_id, today]
        );
        for (const record of records) {
            for (const days of daysBefore) {
                const remindOn = subtractDays(record.dueOn, days);
                if (remindOn > today || record.dueOn < today) continue;
                let transactionOpen = false;
                try {
                    await db.exec("BEGIN IMMEDIATE");
                    transactionOpen = true;
                    const inserted = await db.run(
                        `INSERT OR IGNORE INTO reminders
                         (user_id, pet_id, health_record_id, due_on, remind_on, channel)
                         VALUES (?, ?, ?, ?, ?, 'email')`,
                        [setting.user_id, record.petId, record.id, record.dueOn, remindOn]
                    );
                    if (inserted.changes === 1) {
                        await db.run(
                            `INSERT OR IGNORE INTO email_outbox
                             (user_id, to_address, subject, body, requires_verified, idempotency_key)
                             VALUES (?, ?, ?, ?, 1, ?)`,
                            [setting.user_id, setting.email,
                             `Care due for ${record.petName}: ${record.title}`,
                             `${record.title} for ${record.petName} is due on ${record.dueOn}. This is a reminder of a date you entered in your records.`,
                             `reminder:${record.id}:${record.dueOn}:${remindOn}`]
                        );
                        created++;
                    }
                    await db.exec("COMMIT");
                    transactionOpen = false;
                } catch (error) {
                    if (transactionOpen) await db.exec("ROLLBACK");
                    throw error;
                }
            }
        }
    }
    return created;
}

interface OutboxItem {
    id: number;
    to_address: string;
    subject: string;
    body: string;
    attempts: number;
    idempotency_key: string;
}

function allowedWebhookUrl(raw: string): URL {
    const url = new URL(raw);
    const localDevelopment = process.env.NODE_ENV !== "production" &&
        ["localhost", "127.0.0.1", "::1"].includes(url.hostname);
    if (url.protocol !== "https:" && !localDevelopment) {
        throw new Error("Email webhook URL must use HTTPS");
    }
    if (url.username || url.password || url.hash) {
        throw new Error("Email webhook URL cannot contain credentials or a fragment");
    }
    return url;
}

export async function processOutboxBatch(now = new Date(), limit = 10): Promise<number> {
    const rawUrl = process.env.EMAIL_WEBHOOK_URL;
    const token = process.env.EMAIL_WEBHOOK_TOKEN;
    if (!rawUrl || !token) return 0;
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
        throw new RangeError("limit must be an integer from 1 to 100");
    }
    const webhookUrl = allowedWebhookUrl(rawUrl);
    const nowIso = now.toISOString();
    let processed = 0;

    for (let index = 0; index < limit; index++) {
        let item: OutboxItem | undefined;
        let transactionOpen = false;
        try {
            await db.exec("BEGIN IMMEDIATE");
            transactionOpen = true;
            item = await db.get<OutboxItem>(
                `SELECT outbox.id, outbox.to_address, outbox.subject, outbox.body,
                        outbox.attempts, outbox.idempotency_key
                 FROM email_outbox AS outbox
                 LEFT JOIN notification_settings AS settings ON settings.user_id = outbox.user_id
                 WHERE outbox.next_attempt_at <= ?
                   AND (outbox.status = 'pending' OR outbox.status = 'sending')
                   AND (outbox.requires_verified = 0 OR settings.email_verified_at IS NOT NULL)
                 ORDER BY outbox.id ASC LIMIT 1`,
                nowIso
            );
            if (!item) {
                await db.exec("COMMIT");
                transactionOpen = false;
                break;
            }
            await db.run(
                "UPDATE email_outbox SET status = 'sending', attempts = attempts + 1, next_attempt_at = ? WHERE id = ?",
                [new Date(now.getTime() + 5 * 60 * 1000).toISOString(), item.id]
            );
            await db.exec("COMMIT");
            transactionOpen = false;
        } catch (error) {
            if (transactionOpen) await db.exec("ROLLBACK");
            throw error;
        }

        const attempts = item.attempts + 1;
        try {
            const response = await fetch(webhookUrl, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "Authorization": `Bearer ${token}`,
                    "Idempotency-Key": item.idempotency_key,
                },
                body: JSON.stringify({
                    to: item.to_address,
                    from: process.env.EMAIL_FROM ?? "no-reply@example.invalid",
                    subject: item.subject,
                    text: item.body,
                }),
                redirect: "error",
                signal: AbortSignal.timeout(10_000),
            });
            if (!response.ok) throw new Error(`Email webhook returned HTTP ${response.status}`);
            await db.run(
                "UPDATE email_outbox SET status = 'sent', sent_at = ?, last_error = NULL WHERE id = ? AND status = 'sending'",
                [now.toISOString(), item.id]
            );
            await db.run(
                `UPDATE reminders SET status = 'sent', sent_at = ?
                 WHERE status = 'pending' AND EXISTS (
                    SELECT 1 FROM email_outbox AS outbox
                    WHERE outbox.id = ?
                      AND outbox.user_id = reminders.user_id
                      AND outbox.idempotency_key =
                          'reminder:' || reminders.health_record_id || ':' ||
                          reminders.due_on || ':' || reminders.remind_on
                 )`,
                [now.toISOString(), item.id]
            );
        } catch (error) {
            const message = (error instanceof Error ? error.message : "delivery failed").slice(0, 500);
            const status = attempts >= 8 ? "failed" : "pending";
            const backoffSeconds = Math.min(60 * (2 ** Math.min(attempts - 1, 10)), 86400);
            const nextAttempt = new Date(now.getTime() + backoffSeconds * 1000).toISOString();
            await db.run(
                "UPDATE email_outbox SET status = ?, last_error = ?, next_attempt_at = ? WHERE id = ? AND status = 'sending'",
                [status, message, nextAttempt, item.id]
            );
        }
        processed++;
    }
    return processed;
}

export async function cleanupExpiredOperationalData(now = new Date()): Promise<void> {
    const current = now.toISOString();
    const shareCutoff = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString();
    const outboxCutoff = new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000).toISOString();
    const auditCutoff = new Date(now.getTime() - 365 * 24 * 60 * 60 * 1000).toISOString();

    await db.run(
        "UPDATE notification_settings SET verification_token_hash = NULL, verification_expires_at = NULL WHERE verification_expires_at IS NOT NULL AND verification_expires_at <= ?",
        current
    );
    await db.run(
        "DELETE FROM share_links WHERE expires_at <= ? OR revoked_at <= ?",
        [shareCutoff, shareCutoff]
    );
    await db.run(
        "DELETE FROM calendar_feeds WHERE expires_at <= ? OR revoked_at <= ?",
        [shareCutoff, shareCutoff]
    );
    await db.run(
        "DELETE FROM email_outbox WHERE status IN ('sent', 'failed') AND created_at <= ?",
        outboxCutoff
    );
    await db.run(
        "DELETE FROM reminders WHERE status IN ('sent', 'done', 'dismissed') AND created_at <= ?",
        auditCutoff
    );
    await db.run("DELETE FROM audit_log WHERE created_at <= ?", auditCutoff);
}

// Maintenance and reminder generation run even without a delivery provider; only sending is disabled.
export function startNotificationWorker(): ReturnType<typeof setInterval> {
    const run = async () => {
        try {
            await cleanupExpiredOperationalData();
            await generateDueReminders();
            await processOutboxBatch();
        } catch (error) {
            console.error("Notification worker cycle failed", error);
        }
    };
    void run();
    const timer = setInterval(() => { void run(); }, 60_000);
    timer.unref();
    return timer;
}
