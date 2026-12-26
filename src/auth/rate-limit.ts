import type { NextFunction, Request, Response } from "express";

/** Small in-memory limiter: at most `limit` requests per client IP in each window. */
export function rateLimit(limit: number, windowMs: number) {
    const hits = new Map<string, { count: number; resetAt: number }>();

    return (req: Request, res: Response, next: NextFunction): void => {
        const now = Date.now();
        if (hits.size > 1000) {
            for (const [key, entry] of hits) {
                if (entry.resetAt <= now) {
                    hits.delete(key);
                }
            }
        }

        const key = req.ip ?? "unknown";
        const entry = hits.get(key);
        if (!entry || entry.resetAt <= now) {
            hits.set(key, { count: 1, resetAt: now + windowMs });
            next();
            return;
        }

        entry.count += 1;
        if (entry.count > limit) {
            res.set("Retry-After", String(Math.ceil((entry.resetAt - now) / 1000)));
            res.status(429).json({ error: "Too many attempts. Try again later." });
            return;
        }
        next();
    };
}
