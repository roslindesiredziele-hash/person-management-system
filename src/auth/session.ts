import { randomBytes, timingSafeEqual } from "node:crypto";
import type { NextFunction, Request, Response } from "express";

export const SESSION_COOKIE = "pms_session";
export const CSRF_COOKIE = "pms_csrf";
export const CSRF_HEADER = "x-csrf-token";

function cookieValue(req: Request, name: string): string | null {
    const header = req.headers.cookie ?? "";
    for (const part of header.split(";")) {
        const separator = part.indexOf("=");
        if (separator < 0 || part.slice(0, separator).trim() !== name) continue;
        try {
            return decodeURIComponent(part.slice(separator + 1).trim());
        } catch {
            return null;
        }
    }
    return null;
}

export function readSessionCookie(req: Request): string | null {
    return cookieValue(req, SESSION_COOKIE);
}

export function hasSessionCookie(req: Request): boolean {
    return readSessionCookie(req) !== null;
}

/** Reject explicit cross-origin browser requests, including login CSRF attempts. */
export function isSameOriginRequest(req: Request): boolean {
    const origin = req.get("origin");
    if (!origin) return true;
    const host = req.get("host");
    if (!host) return false;
    try {
        const parsedOrigin = new URL(origin);
        const configuredOrigin = process.env.APP_ORIGIN;
        if (configuredOrigin) {
            return parsedOrigin.origin === new URL(configuredOrigin).origin;
        }

        if (process.env.NODE_ENV !== "production") {
            const requestHost = new URL(`http://${host}`).hostname.toLowerCase();
            const localHosts = new Set(["localhost", "127.0.0.1", "::1"]);
            if (parsedOrigin.hostname.toLowerCase() === requestHost &&
                localHosts.has(requestHost)) {
                // Angular's local dev proxy changes Host to localhost:2000 while
                // the browser Origin remains localhost:4200.
                return true;
            }
        }

        return parsedOrigin.host.toLowerCase() === host.toLowerCase();
    } catch {
        return false;
    }
}

export function requireSameOrigin(req: Request, res: Response, next: NextFunction): void {
    if (!isSameOriginRequest(req)) {
        res.status(403).json({ error: "Cross-origin request rejected" });
        return;
    }
    next();
}

export function validCsrfRequest(req: Request): boolean {
    const cookie = cookieValue(req, CSRF_COOKIE);
    const header = req.get(CSRF_HEADER);
    if (!cookie || !header) return false;
    const a = Buffer.from(cookie);
    const b = Buffer.from(header);
    return a.length === b.length && timingSafeEqual(a, b);
}

export function setSessionCookies(res: Response, token: string, ttlSeconds: number): void {
    const secure = process.env.NODE_ENV === "production";
    const csrf = randomBytes(32).toString("base64url");
    const common = { secure, sameSite: "strict" as const };

    res.cookie(SESSION_COOKIE, token, {
        ...common,
        path: "/api",
        httpOnly: true,
        maxAge: ttlSeconds * 1000
    });
    // The Angular app runs at /, so the readable CSRF cookie must use path=/.
    res.cookie(CSRF_COOKIE, csrf, {
        ...common,
        path: "/",
        httpOnly: false,
        maxAge: ttlSeconds * 1000
    });
}

export function clearSessionCookies(res: Response): void {
    const secure = process.env.NODE_ENV === "production";
    const common = { secure, sameSite: "strict" as const };
    res.clearCookie(SESSION_COOKIE, { ...common, path: "/api", httpOnly: true });
    res.clearCookie(CSRF_COOKIE, { ...common, path: "/", httpOnly: false });
}
