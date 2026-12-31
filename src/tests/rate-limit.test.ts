import type { Request, Response, NextFunction } from "express";
import { afterEach, describe, expect, it, vi } from "vitest";
import { db } from "../db.ts";
import { rateLimit } from "../auth/rate-limit.ts";

function makeRequest(ip: string, username?: string): Request {
    return { ip, method: "POST", body: username ? { username } : {}, socket: { remoteAddress: ip } } as unknown as Request;
}

function makeResponse() {
    const response = {
        set: vi.fn().mockReturnThis(),
        status: vi.fn().mockReturnThis(),
        json: vi.fn().mockReturnThis()
    };
    return response as unknown as Response & {
        set: ReturnType<typeof vi.fn>;
        status: ReturnType<typeof vi.fn>;
        json: ReturnType<typeof vi.fn>;
    };
}

describe("persistent rate limiter", () => {
    const scope = "test-persistent-limiter";

    afterEach(async () => {
        await db.run("DELETE FROM rate_limit_buckets WHERE bucket_key LIKE ?", `${scope}:%`);
    });

    it("shares fixed-window counters across limiter instances using the same SQLite database", async () => {
        const firstLimiter = rateLimit(1, 60_000, scope);
        const firstResponse = makeResponse();
        const firstNext = vi.fn() as unknown as NextFunction;
        await firstLimiter(makeRequest("192.0.2.10"), firstResponse, firstNext);
        expect(firstNext).toHaveBeenCalledOnce();

        const secondLimiter = rateLimit(1, 60_000, scope);
        const secondResponse = makeResponse();
        const secondNext = vi.fn() as unknown as NextFunction;
        await secondLimiter(makeRequest("192.0.2.10"), secondResponse, secondNext);
        expect(secondResponse.status).toHaveBeenCalledWith(429);
        expect(secondNext).not.toHaveBeenCalled();

        const bucket = await db.get<{ hit_count: number }>(
            "SELECT hit_count FROM rate_limit_buckets WHERE bucket_key = ?",
            `${scope}:192.0.2.10`
        );
        expect(bucket?.hit_count).toBe(2);
    });

    it("fails closed when the persistent counter store is unavailable", async () => {
        const limiter = rateLimit(3, 60_000, "auth-store-failure");
        const response = makeResponse();
        const next = vi.fn() as unknown as NextFunction;
        const getSpy = vi.spyOn(db, "get").mockRejectedValueOnce(new Error("database unavailable"));
        try {
            await limiter(makeRequest("192.0.2.30", "store_failure_user"), response, next);
            expect(response.status).toHaveBeenCalledWith(503);
            expect(next).not.toHaveBeenCalled();
        } finally {
            getSpy.mockRestore();
        }
    });

    it("throttles the same account across different client IP addresses", async () => {
        const username = `account-throttle-${Date.now()}`;
        const limiter = rateLimit(1, 60_000, "auth");

        const firstResponse = makeResponse();
        const firstNext = vi.fn() as unknown as NextFunction;
        await limiter(makeRequest("192.0.2.20", username), firstResponse, firstNext);
        expect(firstNext).toHaveBeenCalledOnce();

        const secondResponse = makeResponse();
        const secondNext = vi.fn() as unknown as NextFunction;
        await limiter(makeRequest("192.0.2.21", username), secondResponse, secondNext);
        expect(secondResponse.status).toHaveBeenCalledWith(429);
        expect(secondNext).not.toHaveBeenCalled();
    });
});
