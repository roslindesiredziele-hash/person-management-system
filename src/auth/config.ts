import { randomBytes } from "node:crypto";

const DEV_SECRET = randomBytes(32).toString("hex");

export function getJwtSecret(): string {
    const secret = process.env.JWT_SECRET;

    if (secret !== undefined) {
        if (Buffer.byteLength(secret, "utf8") < 32) {
            throw new Error(
                "JWT_SECRET must contain at least 32 bytes"
            );
        }

        return secret;
    }

    if (process.env.NODE_ENV === "production") {
        throw new Error(
            "JWT_SECRET must be configured in production"
        );
    }

    return DEV_SECRET;
}

const DEFAULT_TTL = 8 * 60 * 60;
const MAX_TTL = 24 * 60 * 60;

export function getTokenTtlSeconds(): number {
    const configured = process.env.JWT_TTL_SECONDS;

    if (configured === undefined) {
        return DEFAULT_TTL;
    }

    const ttl = Number(configured);

    if (
        !Number.isSafeInteger(ttl) ||
        ttl <= 0 ||
        ttl > MAX_TTL
    ) {
        throw new Error(
            "JWT_TTL_SECONDS must be between 1 and 86400"
        );
    }

    return ttl;
}

const DEFAULT_RATE_LIMIT = 30;
const MAX_RATE_LIMIT = 1000;

export function getAuthRateLimit(): number {
    const configured = process.env.AUTH_RATE_LIMIT;

    if (configured === undefined) {
        return DEFAULT_RATE_LIMIT;
    }

    const limit = Number(configured);

    if (
        !Number.isSafeInteger(limit) ||
        limit < 1 ||
        limit > MAX_RATE_LIMIT
    ) {
        throw new Error(
            "AUTH_RATE_LIMIT must be an integer between 1 and 1000"
        );
    }

    return limit;
}

/**
 * Production registration is deliberately opt-in. Non-production environments keep
 * registration enabled by default to preserve the local development workflow.
 */
export function isRegistrationEnabled(
    nodeEnv = process.env.NODE_ENV,
    configured = process.env.ALLOW_REGISTRATION
): boolean {
    return nodeEnv === "production"
        ? configured === "true"
        : configured !== "false";
}
