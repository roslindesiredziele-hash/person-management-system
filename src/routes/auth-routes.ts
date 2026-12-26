import { Router } from "express";
import type { Request, Response } from "express";
import { db } from "../db.ts";
import { hashPassword, signToken, verifyPassword } from "../auth/crypto.ts";
import { getAuthRateLimit, getJwtSecret, getTokenTtlSeconds } from "../auth/config.ts";
import { requireAuth } from "../auth/middleware.ts";
import { rateLimit } from "../auth/rate-limit.ts";
import { parseCredentials } from "../validation.ts";

export const authRouter = Router();

interface UserRow {
    id: number;
    username: string;
    password_hash: string;
}

// Resolve and validate security configuration during application startup.
const JWT_SECRET = getJwtSecret();
const TOKEN_TTL_SECONDS = getTokenTtlSeconds();
const attemptLimiter = rateLimit(getAuthRateLimit(), 15 * 60 * 1000);

// Used to spend the same time on unknown usernames as on wrong passwords.
const dummyHash = await hashPassword("not-a-real-password");

function issueToken(user: { id: number; username: string }): string {
    return signToken({ sub: user.id, username: user.username }, JWT_SECRET, TOKEN_TTL_SECONDS);
}

authRouter.post('/register', attemptLimiter, async (req: Request, res: Response) => {
    if (process.env.ALLOW_REGISTRATION === 'false') {
        res.status(403).json({ error: 'Registration is disabled' });
        return;
    }

    const parsed = parseCredentials(req.body);
    if (!parsed.ok) {
        res.status(400).json({ error: parsed.error });
        return;
    }
    const { username, password } = parsed.value;

    const existing = await db.get<{ id: number }>('SELECT id FROM users WHERE username = ?', username);
    if (existing) {
        res.status(409).json({ error: 'Username already taken' });
        return;
    }

    try {
        const user = await db.get<{ id: number; username: string }>(
            'INSERT INTO users (username, password_hash) VALUES (?, ?) RETURNING id, username',
            [username, await hashPassword(password)]
        );
        res.status(201).json({ token: issueToken(user!), user });
    } catch (error) {
        if ((error as { code?: string }).code === 'SQLITE_CONSTRAINT_UNIQUE') {
            res.status(409).json({ error: 'Username already taken' });
            return;
        }
        throw error;
    }
});

authRouter.post('/login', attemptLimiter, async (req: Request, res: Response) => {
    const parsed = parseCredentials(req.body);
    if (!parsed.ok) {
        res.status(401).json({ error: 'Invalid username or password' });
        return;
    }
    const { username, password } = parsed.value;

    const user = await db.get<UserRow>('SELECT id, username, password_hash FROM users WHERE username = ?', username);
    const valid = await verifyPassword(password, user?.password_hash ?? dummyHash);

    if (!user || !valid) {
        res.status(401).json({ error: 'Invalid username or password' });
        return;
    }

    res.json({ token: issueToken(user), user: { id: user.id, username: user.username } });
});

authRouter.get('/me', requireAuth, (_req: Request, res: Response) => {
    res.json(res.locals.user);
});
