import { createHash, randomBytes } from "node:crypto";
import { Router } from "express";
import type { Request, Response } from "express";
import { db } from "../db.ts";
import { hashPassword, signToken, verifyPassword } from "../auth/crypto.ts";
import { getAuthRateLimit, getJwtSecret, getTokenTtlSeconds, isRegistrationEnabled } from "../auth/config.ts";
import { requireAdmin, requireAuth } from "../auth/middleware.ts";
import { rateLimit } from "../auth/rate-limit.ts";
import { parseCredentials } from "../validation.ts";
import { isBreachedPassword } from "../auth/breached-password.ts";
import { writeAuditLog } from "../security/audit.ts";
import { clearSessionCookies, requireSameOrigin, setSessionCookies } from "../auth/session.ts";
import {
    createTotpSecret, decryptTotpSecret, encryptTotpSecret, getTotpCounter,
    generateRecoveryCodes, hashRecoveryCode
} from "../auth/mfa.ts";

export const authRouter = Router();

interface UserRow {
    id: number;
    username: string;
    password_hash: string;
    role: "user" | "admin";
    token_version: number;
    mfa_enabled: number;
    mfa_secret_enc: string | null;
    mfa_recovery_hashes: string | null;
    mfa_last_counter?: number | null;
}

const JWT_SECRET = getJwtSecret();
const TOKEN_TTL_SECONDS = getTokenTtlSeconds();
const attemptLimiter = rateLimit(getAuthRateLimit(), 15 * 60 * 1000, "auth");
const mfaAttemptLimiter = rateLimit(10, 5 * 60 * 1000, "mfa");
const dummyHash = await hashPassword("not-a-real-password");

function issueToken(user: Pick<UserRow, "id" | "username" | "token_version">): string {
    return signToken(
        { sub: user.id, username: user.username, ver: user.token_version },
        JWT_SECRET,
        TOKEN_TTL_SECONDS
    );
}

function challengeHash(challenge: string): string {
    return createHash("sha256").update(challenge).digest("hex");
}

function safeJsonArray(value: string | null): string[] {
    if (!value) return [];
    try {
        const parsed: unknown = JSON.parse(value);
        return Array.isArray(parsed) && parsed.every((item) => typeof item === "string") ? parsed : [];
    } catch {
        return [];
    }
}

authRouter.post('/register', requireSameOrigin, attemptLimiter, async (req: Request, res: Response) => {
    if (!isRegistrationEnabled()) {
        res.status(403).json({ error: 'Registration is disabled' });
        return;
    }
    const parsed = parseCredentials(req.body);
    if (!parsed.ok) { res.status(400).json({ error: parsed.error }); return; }
    const { username, password } = parsed.value;

    let breached: boolean;
    try {
        breached = await isBreachedPassword(password);
    } catch {
        res.status(503).json({ error: "Password screening is temporarily unavailable; please try again" });
        return;
    }
    if (breached) {
        res.status(400).json({ error: "Choose a password that has not appeared in known data breaches" });
        return;
    }

    const existing = await db.get<{ id: number }>('SELECT id FROM users WHERE username = ?', username);
    if (existing) { res.status(409).json({ error: 'Username already taken' }); return; }

    try {
        const user = await db.get<UserRow>(
            "INSERT INTO users (username, password_hash) VALUES (?, ?) RETURNING id, username, password_hash, role, token_version, mfa_enabled, mfa_secret_enc, mfa_recovery_hashes",
            [username, await hashPassword(password)]
        );
        await writeAuditLog(user!.id, "auth.register", "user", user!.id, {}, req.ip ?? null);
        setSessionCookies(res, issueToken(user!), TOKEN_TTL_SECONDS);
        res.status(201).json({ user: { id: user!.id, username: user!.username, role: user!.role, mfaEnabled: user!.mfa_enabled === 1 } });
    } catch (error) {
        if ((error as { code?: string }).code === 'SQLITE_CONSTRAINT_UNIQUE') {
            res.status(409).json({ error: 'Username already taken' });
            return;
        }
        throw error;
    }
});

authRouter.post('/login', requireSameOrigin, attemptLimiter, async (req: Request, res: Response) => {
    const parsed = parseCredentials(req.body);
    if (!parsed.ok) {
        await writeAuditLog(null, "auth.login_failed", "user", null, { reason: "invalid_credentials_format" }, req.ip ?? null);
        res.status(401).json({ error: 'Invalid username or password' });
        return;
    }
    const { username, password } = parsed.value;
    const user = await db.get<UserRow>(
        "SELECT id, username, password_hash, role, token_version, mfa_enabled, mfa_secret_enc, mfa_recovery_hashes FROM users WHERE username = ?",
        username
    );
    const valid = await verifyPassword(password, user?.password_hash ?? dummyHash);
    if (!user || !valid) {
        await writeAuditLog(user?.id ?? null, "auth.login_failed", "user", user?.id ?? null, { reason: "invalid_credentials" }, req.ip ?? null);
        res.status(401).json({ error: 'Invalid username or password' });
        return;
    }

    const now = Date.now();
    // Opportunistically remove expired challenges and consumed challenges older than 24 hours.
    await db.run(
        "DELETE FROM mfa_login_challenges WHERE expires_at <= ? OR consumed_at <= ?",
        [now, now - 24 * 60 * 60 * 1000]
    );

    if (user.mfa_enabled === 1) {
        const challenge = randomBytes(32).toString("base64url");
        await db.run(
            "INSERT INTO mfa_login_challenges (challenge_hash, user_id, expires_at) VALUES (?, ?, ?)",
            [challengeHash(challenge), user.id, now + 5 * 60 * 1000]
        );
        await writeAuditLog(user.id, "auth.mfa_challenge", "user", user.id, {}, req.ip ?? null);
        res.status(202).json({ mfaRequired: true, challengeId: challenge });
        return;
    }

    await writeAuditLog(user.id, "auth.login", "user", user.id, {}, req.ip ?? null);
    setSessionCookies(res, issueToken(user), TOKEN_TTL_SECONDS);
    res.json({ user: { id: user.id, username: user.username, role: user.role, mfaEnabled: user.mfa_enabled === 1 } });
});

authRouter.post('/mfa/verify', requireSameOrigin, mfaAttemptLimiter, async (req: Request, res: Response) => {
    const challenge = req.body?.challengeId;
    const code = req.body?.code;
    if (typeof challenge !== "string" || !/^[A-Za-z0-9_-]{40,50}$/.test(challenge) ||
        typeof code !== "string" || !/^(?:[0-9]{6}|[a-fA-F0-9]{16}|[a-fA-F0-9]{32})$/.test(code)) {
        res.status(400).json({ error: "Invalid MFA challenge or code" });
        return;
    }

    const row = await db.get<{ user_id: number; expires_at: number; attempts: number; consumed_at: number | null }>(
        "SELECT user_id, expires_at, attempts, consumed_at FROM mfa_login_challenges WHERE challenge_hash = ?",
        challengeHash(challenge)
    );
    if (!row || row.consumed_at !== null || row.expires_at <= Date.now() || row.attempts >= 5) {
        res.status(401).json({ error: "MFA challenge expired or invalid" });
        return;
    }

    const user = await db.get<UserRow>(
        "SELECT id, username, password_hash, role, token_version, mfa_enabled, mfa_secret_enc, mfa_recovery_hashes, mfa_last_counter FROM users WHERE id = ?",
        row.user_id
    );
    if (!user || user.mfa_enabled !== 1 || !user.mfa_secret_enc) {
        res.status(401).json({ error: "MFA challenge expired or invalid" });
        return;
    }

    let accepted = false;
    let matchedTotpCounter: number | null = null;
    const originalRecoveryHashes = user.mfa_recovery_hashes;
    let recoveryHashes = safeJsonArray(originalRecoveryHashes);
    if (/^[0-9]{6}$/.test(code)) {
        matchedTotpCounter = getTotpCounter(decryptTotpSecret(user.mfa_secret_enc), code);
        accepted = matchedTotpCounter !== null &&
            (user.mfa_last_counter === null || user.mfa_last_counter === undefined ||
                matchedTotpCounter > user.mfa_last_counter);
    } else {
        const candidate = hashRecoveryCode(code);
        const index = recoveryHashes.indexOf(candidate);
        if (index >= 0) {
            recoveryHashes = recoveryHashes.filter((_, itemIndex) => itemIndex !== index);
            accepted = true;
        }
    }

    if (!accepted) {
        await db.run("UPDATE mfa_login_challenges SET attempts = attempts + 1 WHERE challenge_hash = ? AND consumed_at IS NULL", challengeHash(challenge));
        await writeAuditLog(user.id, "auth.mfa_failed", "user", user.id, {}, req.ip ?? null);
        res.status(401).json({ error: "Invalid authenticator code" });
        return;
    }

    const consumed = await db.run(
        "UPDATE mfa_login_challenges SET consumed_at = ? WHERE challenge_hash = ? AND consumed_at IS NULL AND expires_at > ? AND attempts < 5",
        [Date.now(), challengeHash(challenge), Date.now()]
    );
    if (consumed.changes !== 1) {
        res.status(401).json({ error: "MFA challenge expired or already used" });
        return;
    }
    if (/^(?:[a-fA-F0-9]{16}|[a-fA-F0-9]{32})$/.test(code)) {
        // Compare-and-swap prevents concurrent challenges consuming one recovery code twice.
        const recoveryUpdate = await db.run(
            "UPDATE users SET mfa_recovery_hashes = ? WHERE id = ? AND mfa_recovery_hashes IS ? AND mfa_enabled = 1",
            [JSON.stringify(recoveryHashes), user.id, originalRecoveryHashes]
        );
        if (recoveryUpdate.changes !== 1) {
            res.status(401).json({ error: "Recovery code has already been used or is invalid" });
            return;
        }
    } else {
        // A TOTP counter can authenticate only once, even across separate challenges.
        const counterUpdate = await db.run(
            "UPDATE users SET mfa_last_counter = ? WHERE id = ? AND mfa_enabled = 1 AND (mfa_last_counter IS NULL OR mfa_last_counter < ?)",
            [matchedTotpCounter, user.id, matchedTotpCounter]
        );
        if (counterUpdate.changes !== 1) {
            res.status(401).json({ error: "Authenticator code has already been used" });
            return;
        }
    }
    await writeAuditLog(user.id, "auth.mfa_login", "user", user.id, { recoveryCodeUsed: /^(?:[a-fA-F0-9]{16}|[a-fA-F0-9]{32})$/.test(code) }, req.ip ?? null);
    setSessionCookies(res, issueToken(user), TOKEN_TTL_SECONDS);
    res.json({ user: { id: user.id, username: user.username, role: user.role, mfaEnabled: true } });
});

authRouter.post('/mfa/setup', requireAuth, async (req: Request, res: Response) => {
    const user = res.locals.user as { id: number; username: string };
    const current = await db.get<{ mfa_enabled: number; mfa_secret_enc: string | null }>(
        "SELECT mfa_enabled, mfa_secret_enc FROM users WHERE id = ?", user.id
    );
    if (current?.mfa_enabled === 1) {
        res.status(409).json({ error: "MFA is already enabled" });
        return;
    }
    const secret = createTotpSecret();
    const encryptedSecret = encryptTotpSecret(secret);
    const setup = await db.run(
        "UPDATE users SET mfa_secret_enc = ?, mfa_last_counter = NULL WHERE id = ? AND mfa_enabled = 0 AND mfa_secret_enc IS ?",
        [encryptedSecret, user.id, current?.mfa_secret_enc ?? null]
    );
    if (setup.changes !== 1) {
        res.status(409).json({ error: "MFA setup changed; start setup again" });
        return;
    }
    await writeAuditLog(user.id, "auth.mfa_setup_started", "user", user.id, {}, req.ip ?? null);
    const label = encodeURIComponent(`Person Management System:${user.username}`);
    res.json({
        secret,
        otpauthUrl: `otpauth://totp/${label}?secret=${secret}&issuer=Person%20Management%20System&algorithm=SHA1&digits=6&period=30`
    });
});

authRouter.post('/mfa/enable', requireAuth, async (req: Request, res: Response) => {
    const user = res.locals.user as { id: number; username: string };
    const code = req.body?.code;
    if (typeof code !== "string" || !/^[0-9]{6}$/.test(code)) {
        res.status(400).json({ error: "A six-digit authenticator code is required" });
        return;
    }
    const row = await db.get<{ mfa_secret_enc: string | null; mfa_enabled: number }>(
        "SELECT mfa_secret_enc, mfa_enabled FROM users WHERE id = ?", user.id
    );
    const matchedCounter = row?.mfa_secret_enc
        ? getTotpCounter(decryptTotpSecret(row.mfa_secret_enc), code)
        : null;
    if (!row?.mfa_secret_enc || row.mfa_enabled === 1 || matchedCounter === null) {
        res.status(400).json({ error: "Authenticator code is invalid" });
        return;
    }
    const recoveryCodes = generateRecoveryCodes();
    const hashes = recoveryCodes.map(hashRecoveryCode);
    const enabled = await db.run(
        "UPDATE users SET mfa_enabled = 1, mfa_recovery_hashes = ?, mfa_last_counter = ?, token_version = token_version + 1 WHERE id = ? AND mfa_enabled = 0 AND mfa_secret_enc = ?",
        [JSON.stringify(hashes), matchedCounter, user.id, row.mfa_secret_enc]
    );
    if (enabled.changes !== 1) {
        res.status(409).json({ error: "MFA setup changed or is already enabled" });
        return;
    }
    await writeAuditLog(user.id, "auth.mfa_enabled", "user", user.id, {}, req.ip ?? null);
    clearSessionCookies(res);
    res.json({ recoveryCodes });
});

authRouter.post('/mfa/disable', requireAuth, async (req: Request, res: Response) => {
    const user = res.locals.user as { id: number; username: string };
    const code = req.body?.code;
    const row = await db.get<{ mfa_secret_enc: string | null; mfa_enabled: number; mfa_last_counter: number | null }>(
        "SELECT mfa_secret_enc, mfa_enabled, mfa_last_counter FROM users WHERE id = ?", user.id
    );
    const matchedCounter = typeof code === "string" && row?.mfa_secret_enc
        ? getTotpCounter(decryptTotpSecret(row.mfa_secret_enc), code)
        : null;
    if (!row?.mfa_enabled || !row.mfa_secret_enc || matchedCounter === null ||
        (row.mfa_last_counter !== null && matchedCounter <= row.mfa_last_counter)) {
        res.status(400).json({ error: "Authenticator code is invalid or already used" });
        return;
    }
    const disabled = await db.run(
        "UPDATE users SET mfa_enabled = 0, mfa_secret_enc = NULL, mfa_recovery_hashes = NULL, mfa_last_counter = NULL, token_version = token_version + 1 WHERE id = ? AND mfa_enabled = 1 AND (mfa_last_counter IS NULL OR mfa_last_counter < ?)",
        [user.id, matchedCounter]
    );
    if (disabled.changes !== 1) {
        res.status(400).json({ error: "Authenticator code is invalid or already used" });
        return;
    }
    await writeAuditLog(user.id, "auth.mfa_disabled", "user", user.id, {}, req.ip ?? null);
    clearSessionCookies(res);
    res.status(204).end();
});

authRouter.post('/logout', requireAuth, async (req: Request, res: Response) => {
    const user = res.locals.user as { id: number; username: string };
    await db.run("UPDATE users SET token_version = token_version + 1 WHERE id = ?", user.id);
    await writeAuditLog(user.id, "auth.logout", "user", user.id, {}, req.ip ?? null);
    clearSessionCookies(res);
    res.status(204).end();
});

authRouter.get('/audit', requireAuth, requireAdmin, async (req: Request, res: Response) => {
    const rawLimit = typeof req.query.limit === "string" ? Number(req.query.limit) : 100;
    if (!Number.isSafeInteger(rawLimit) || rawLimit < 1 || rawLimit > 200) {
        res.status(400).json({ error: "limit must be an integer from 1 to 200" });
        return;
    }
    const rows = await db.all<{
        id: number; actor_user_id: number | null; action: string; entity_type: string;
        entity_id: number | null; metadata_json: string; ip_address: string | null; created_at: string;
    }[]>(
        "SELECT id, actor_user_id, action, entity_type, entity_id, metadata_json, ip_address, created_at FROM audit_log ORDER BY id DESC LIMIT ?",
        rawLimit
    );
    res.json(rows);
});

authRouter.get('/me', requireAuth, (_req: Request, res: Response) => {
    res.json(res.locals.user);
});
