import { createHash } from "node:crypto";

/**
 * Checks a password against the Pwned Passwords range API using k-anonymity.
 * Only the first five SHA-1 hex characters leave this server; the password and
 * full digest are never sent. Network failures fail closed for registration.
 */
export async function isBreachedPassword(password: string): Promise<boolean> {
    // Unit tests use deterministic credentials and must not depend on an external API.
    if (process.env.NODE_ENV === "test") return false;

    const digest = createHash("sha1").update(password, "utf8").digest("hex").toUpperCase();
    const prefix = digest.slice(0, 5);
    const suffix = digest.slice(5);

    const response = await fetch(`https://api.pwnedpasswords.com/range/${prefix}`, {
        headers: { "Add-Padding": "true", "User-Agent": "PersonManagementSystem-password-check" },
        signal: AbortSignal.timeout(5000)
    });

    if (!response.ok) {
        throw new Error("Breached-password screening service is unavailable");
    }

    const body = await response.text();
    return body.split(/\r?\n/).some((line) => {
        const [candidate, count] = line.trim().split(":");
        return candidate?.toUpperCase() === suffix && Number(count) > 0;
    });
}
