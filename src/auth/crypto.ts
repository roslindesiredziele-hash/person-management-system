import { createHmac, randomBytes, scrypt, timingSafeEqual } from "node:crypto";

const KEY_LENGTH = 64;
const MAX_TOKEN_TTL_SECONDS = 24 * 60 * 60;

function scryptAsync(password: string, salt: Buffer): Promise<Buffer> {
    return new Promise((resolve, reject) => {
        scrypt(password, salt, KEY_LENGTH, (error, derivedKey) => {
            if (error) {
                reject(error);
            } else {
                resolve(derivedKey);
            }
        });
    });
}

/** Hashes a password with scrypt. Format: scrypt$<salt hex>$<hash hex>. */
export async function hashPassword(password: string): Promise<string> {
    const salt = randomBytes(16);
    const hash = await scryptAsync(password, salt);
    return `scrypt$${salt.toString("hex")}$${hash.toString("hex")}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
    const parts = stored.split("$");

    if (parts.length !== 3) {
        return false;
    }

    const [scheme, saltHex, hashHex] = parts;

    if (
        scheme !== "scrypt" ||
        !/^[0-9a-f]{32}$/i.test(saltHex) ||
        !/^[0-9a-f]{128}$/i.test(hashHex)
    ) {
        return false;
    }

    const salt = Buffer.from(saltHex, "hex");
    const expected = Buffer.from(hashHex, "hex");

    const actual = await scryptAsync(password, salt);

    return timingSafeEqual(expected, actual);
}

export interface TokenClaims {
    sub: number;
    username: string;
    ver?: number;
}

export interface TokenPayload extends TokenClaims {
    ver: number;
    iat: number;
    exp: number;
}

function base64url(value: Buffer | string): string {
    return Buffer.from(value).toString("base64url");
}

/** Creates a signed JWT (HS256). `now` is in milliseconds and exists for testing. */
export function signToken(claims: TokenClaims, secret: string, ttlSeconds = 3600, now = Date.now()): string {
    const issuedAt = Math.floor(now / 1000);
    const header = base64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
    const payload = base64url(JSON.stringify({ ...claims, ver: claims.ver ?? 0, iat: issuedAt, exp: issuedAt + ttlSeconds }));
    const signature = createHmac("sha256", secret).update(`${header}.${payload}`).digest("base64url");
    return `${header}.${payload}.${signature}`;
}

/** Returns the payload of a valid, unexpired HS256 token, or null. */
export function verifyToken(token: string, secret: string, now = Date.now()): TokenPayload | null {
    const parts = token.split(".");
    if (parts.length !== 3) {
        return null;
    }
    const [header, payload, signature] = parts as [string, string, string];

    const expected = createHmac("sha256", secret).update(`${header}.${payload}`).digest();
    const given = Buffer.from(signature, "base64url");
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
        return null;
    }

    try {
        const headerJson = JSON.parse(Buffer.from(header, "base64url").toString("utf8")) as { alg?: string };
        if (headerJson.alg !== "HS256") {
            return null;
        }

        const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as Partial<TokenPayload>;
        const nowSeconds = Math.floor(now / 1000);

        if (
            !Number.isSafeInteger(claims.sub) ||
            (claims.sub as number) <= 0 ||
            typeof claims.username !== "string" ||
            claims.username.trim() === "" ||
            !Number.isSafeInteger(claims.ver ?? 0) ||
            (claims.ver ?? 0) < 0 ||
            !Number.isSafeInteger(claims.iat) ||
            (claims.iat as number) < 0 ||
            (claims.iat as number) > nowSeconds ||
            !Number.isSafeInteger(claims.exp) ||
            (claims.exp as number) <= nowSeconds ||
            (claims.exp as number) <= (claims.iat as number) ||
            (claims.exp as number) - (claims.iat as number) > MAX_TOKEN_TTL_SECONDS
        ) {
            return null;
        }

        return {
            sub: claims.sub as number,
            username: claims.username,
            ver: (claims.ver ?? 0) as number,
            iat: claims.iat as number,
            exp: claims.exp as number
        };
    } catch {
        return null;
    }
}
