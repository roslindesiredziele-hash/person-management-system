import type { NextFunction, Request, Response } from "express";
import { verifyToken } from "./crypto.ts";
import { getJwtSecret } from "./config.ts";
import { db } from "../db.ts";
import { isSameOriginRequest, readSessionCookie, validCsrfRequest } from "./session.ts";

export interface AuthUser {
    id: number;
    username: string;
    role: "user" | "admin";
    tokenVersion: number;
    mfaEnabled: boolean;
}

/** Rejects absent, invalid, expired or revoked HttpOnly-cookie sessions. */
export async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
    const cookieToken = readSessionCookie(req);
    const claims = cookieToken ? verifyToken(cookieToken, getJwtSecret()) : null;

    if (cookieToken && !["GET", "HEAD", "OPTIONS"].includes(req.method.toUpperCase()) &&
        (!validCsrfRequest(req) || !isSameOriginRequest(req))) {
        res.status(403).json({ error: "CSRF validation failed" });
        return;
    }

    if (!claims) {
        res.status(401).json({ error: "Authentication required" });
        return;
    }

    const account = await db.get<{
        id: number;
        username: string;
        role: "user" | "admin";
        token_version: number;
        mfa_enabled: number;
    }>(
        "SELECT id, username, role, token_version, mfa_enabled FROM users WHERE id = ?",
        claims.sub
    );

    if (
        !account ||
        account.username !== claims.username ||
        account.token_version !== claims.ver
    ) {
        res.status(401).json({ error: "Session expired or revoked" });
        return;
    }

    res.locals.user = {
        id: account.id,
        username: account.username,
        role: account.role,
        tokenVersion: account.token_version,
        mfaEnabled: account.mfa_enabled === 1
    } satisfies AuthUser;
    next();
}

export function requireAdmin(_req: Request, res: Response, next: NextFunction): void {
    if (res.locals.user?.role !== "admin") {
        res.status(403).json({ error: "Administrator access required" });
        return;
    }
    if (res.locals.user?.mfaEnabled !== true) {
        res.status(403).json({ error: "Administrator MFA must be enabled before using administrative actions" });
        return;
    }
    next();
}
