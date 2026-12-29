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
        // IPv6 clients are grouped by /64 to limit address-rotation evasion.
        return `${parts.slice(0, 4).join(":")}::/64`;
    }

    return "unknown";
}

/**
 * Persistent fixed-window limiter backed by SQLite. Requests from multiple
 * application processes sharing the same DATABASE_PATH share the same bucket.
 * Do not enable Express trust proxy unless the proxy chain is configured.
 */
export function rateLimit(limit: number, windowMs: number, scope = "auth") {
    if (!Number.isSafeInteger(limit) || limit < 1 || !Number.isSafeInteger(windowMs) || windowMs < 1) {
        throw new Error("Invalid rate-limit configuration");
    }

    let requestsSinceCleanup = 0;

    return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
        const now = Date.now();
        const key = `${scope}:${normalizedIp(req.ip ?? req.socket.remoteAddress ?? "unknown")}`;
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

        requestsSinceCleanup += 1;
        if (requestsSinceCleanup >= 500) {
            requestsSinceCleanup = 0;
            await db.run(
                "DELETE FROM rate_limit_buckets WHERE window_start + ? <= ?",
                [windowMs * 2, now]
            );
        }

        if (!bucket) {
            res.status(503).json({ error: "Rate limiting is temporarily unavailable" });
            return;
        }

        const resetAt = bucket.window_start + windowMs;
        if (bucket.hit_count > limit) {
            res.set("Retry-After", String(Math.max(1, Math.ceil((resetAt - now) / 1000))));
            res.status(429).json({ error: "Too many attempts. Try again later." });
            return;
        }

        next();
    };
}
