import {
    createCipheriv, createDecipheriv, createHmac, createHash,
    randomBytes, timingSafeEqual
} from "node:crypto";

const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

function base32Encode(input: Buffer): string {
    let bits = 0;
    let value = 0;
    let output = "";
    for (const byte of input) {
        value = (value << 8) | byte;
        bits += 8;
        while (bits >= 5) {
            output += BASE32[(value >>> (bits - 5)) & 31];
            bits -= 5;
        }
    }
    if (bits > 0) output += BASE32[(value << (5 - bits)) & 31];
    return output;
}

function base32Decode(input: string): Buffer {
    let bits = 0;
    let value = 0;
    const output: number[] = [];
    for (const char of input.toUpperCase().replace(/=+$/g, "")) {
        const index = BASE32.indexOf(char);
        if (index < 0) throw new Error("Invalid authenticator secret");
        value = (value << 5) | index;
        bits += 5;
        if (bits >= 8) {
            output.push((value >>> (bits - 8)) & 255);
            bits -= 8;
        }
    }
    return Buffer.from(output);
}

function encryptionKey(): Buffer {
    const configured = process.env.MFA_ENCRYPTION_KEY ?? "";
    if (!/^[0-9a-f]{64}$/i.test(configured)) {
        throw new Error("MFA_ENCRYPTION_KEY must be a 32-byte hexadecimal key");
    }
    return Buffer.from(configured, "hex");
}

export function createTotpSecret(): string {
    return base32Encode(randomBytes(20));
}

export function encryptTotpSecret(secret: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
    const encrypted = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
    return [iv, cipher.getAuthTag(), encrypted].map((part) => part.toString("base64url")).join(".");
}

export function decryptTotpSecret(value: string): string {
    const [ivText, tagText, encryptedText] = value.split(".");
    if (!ivText || !tagText || !encryptedText) throw new Error("Invalid encrypted MFA secret");
    const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), Buffer.from(ivText, "base64url"));
    decipher.setAuthTag(Buffer.from(tagText, "base64url"));
    return Buffer.concat([
        decipher.update(Buffer.from(encryptedText, "base64url")),
        decipher.final()
    ]).toString("utf8");
}

function totpAt(secret: string, counter: number): string {
    const counterBuffer = Buffer.alloc(8);
    counterBuffer.writeBigUInt64BE(BigInt(counter));
    const digest = createHmac("sha1", base32Decode(secret)).update(counterBuffer).digest();
    const offset = digest[digest.length - 1] & 0x0f;
    const binary = ((digest[offset] & 0x7f) << 24) |
        ((digest[offset + 1] & 0xff) << 16) |
        ((digest[offset + 2] & 0xff) << 8) |
        (digest[offset + 3] & 0xff);
    return String(binary % 1_000_000).padStart(6, "0");
}

/**
 * Returns the matched moving counter, or null when the code is invalid.
 * Returning the counter lets callers atomically reject TOTP replay.
 */
export function getTotpCounter(secret: string, supplied: string, now = Date.now()): number | null {
    if (!/^\d{6}$/.test(supplied)) return null;
    const current = Math.floor(now / 30_000);
    const actual = Buffer.from(supplied);
    let matched: number | null = null;
    for (const drift of [-1, 0, 1]) {
        const candidate = current + drift;
        if (candidate < 0) continue;
        const expected = Buffer.from(totpAt(secret, candidate));
        if (expected.length === actual.length && timingSafeEqual(expected, actual)) {
            matched = matched === null ? candidate : Math.max(matched, candidate);
        }
    }
    return matched;
}

export function verifyTotp(secret: string, supplied: string, now = Date.now()): boolean {
    return getTotpCounter(secret, supplied, now) !== null;
}

export function generateRecoveryCodes(count = 8): string[] {
    return Array.from({ length: count }, () => randomBytes(16).toString("hex"));
}

export function hashRecoveryCode(code: string): string {
    return createHash("sha256").update(code.trim().toLowerCase()).digest("hex");
}
