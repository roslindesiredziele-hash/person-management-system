import { createHash } from "node:crypto";
import { isIP } from "node:net";
import type { NextFunction, Request, Response } from "express";
import { db } from "../db.ts";

function normalizedIp(value: string): string {
    const ip = value.split("%", 1)[0].toLowerCase();
    if (isIP(ip) === 4) return ip;
    if (ip.startsWith("::ffff:")) {
        const mappedIpv4 = ip.slice("::ffff:".length);
        if (isIP(mappedIpv4) === 4) return mappedIpv4;
    }

    if (isIP(ip) === 6) {
        const [left = "", right = ""] = ip.split("::");
        const leftParts = left ? left.split(":") : [];
        const rightParts = right ? right.split(":") : [];
        const missing = Math.max(0, 8 - leftParts.length - rightParts.length);
        const parts = [
            ...leftParts,
            ...Array.from({ length: missing }, () => "0"),
            ...rightParts
        ].map((part) => part.padStart(4, "0"));
        return `${parts.slice(0, 4).join(":")}::/64`;
    }

    return "unknown";
}

/**
 * Persistent fixed-window limiter backed by SQLite. Auth requests consume both
 * an IP bucket and (when a username is present) a username bucket, so rotating
 * IPs does not remove the account-level throttle. Processes sharing DATABASE_PATH
 * share counters. Do not enable Express trust proxy without configuring the proxy chain.
 */
export function rateLimit(limit: number, windowMs: number, scope = "auth") {
    if (!Number.isSafeInteger(limit) || limit < 1 || !Number.isSafeInteger(windowMs) || windowMs < 1) {
        throw new Error("Invalid rate-limit configuration");
    }

    let requestsSinceCleanup = 0;

    return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
        const now = Date.now();
        const ip = normalizedIp(req.ip ?? req.socket.remoteAddress ?? "unknown");
        const keys = [`${scope}:${ip}`];

        if (scope === "auth" && typeof req.body?.username === "string" && req.body.username.trim()) {
            const accountHash = createHash("sha256")
                .update(req.body.username.trim().toLowerCase())
                .digest("hex")
                .slice(0, 32);
            keys.push(`${scope}:account:${accountHash}`);
        }

        let blockedUntil = 0;
        for (const key of keys) {
            let bucket: { hit_count: number; window_start: number } | undefined;
            try {
                bucket = await db.get<{ hit_count: number; window_start: number }>(
                    `INSERT INTO rate_limit_buckets (bucket_key, window_start, hit_count)
                     VALUES (?, ?, 1)
                     ON CONFLICT(bucket_key) DO UPDATE SET
                         hit_count = CASE
                             WHEN rate_limit_buckets.window_start + ? <= ? THEN 1
                             ELSE rate_limit_buckets.hit_count + 1
                         END,
                         window_start = CASE
                             WHEN rate_limit_buckets.window_start + ? <= ? THEN excluded.window_start
                             ELSE rate_limit_buckets.window_start
                         END
                     RETURNING hit_count, window_start`,
                    [key, now, windowMs, now, windowMs, now]
                );
            } catch {
                res.status(503).json({ error: "Rate limiting is temporarily unavailable" });
                return;
            }

            if (!bucket) {
                res.status(503).json({ error: "Rate limiting is temporarily unavailable" });
                return;
            }
            if (bucket.hit_count > limit) {
                blockedUntil = Math.max(blockedUntil, bucket.window_start + windowMs);
            }
        }

        requestsSinceCleanup += 1;
        if (requestsSinceCleanup >= 500) {
            requestsSinceCleanup = 0;
            await db.run(
                "DELETE FROM rate_limit_buckets WHERE window_start + ? <= ?",
                [windowMs * 2, now]
            );
        }

        if (blockedUntil > now) {
            res.set("Retry-After", String(Math.max(1, Math.ceil((blockedUntil - now) / 1000))));
            res.status(429).json({ error: "Too many attempts. Try again later." });
            return;
        }

        next();
    };
}
