import type { NextFunction, Request, Response } from "express";
import { verifyToken } from "./crypto.ts";
import { getJwtSecret } from "./config.ts";

export interface AuthUser {
    id: number;
    username: string;
}

/** Rejects the request with 401 unless it carries a valid Bearer token. */
export function requireAuth(req: Request, res: Response, next: NextFunction): void {
    const authorization = req.headers.authorization?.trim() ?? "";
    const match = /^Bearer\s+([^\s]+)$/i.exec(authorization);
    const claims = match ? verifyToken(match[1], getJwtSecret()) : null;

    if (!claims) {
        res.status(401).json({ error: "Authentication required" });
        return;
    }

    const user: AuthUser = { id: claims.sub, username: claims.username };
    res.locals.user = user;
    next();
}
