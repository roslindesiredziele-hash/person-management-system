import { afterEach, describe, expect, it, vi } from "vitest";
import {
    createTotpSecret, decryptTotpSecret, encryptTotpSecret,
    generateRecoveryCodes, hashRecoveryCode, verifyTotp
} from "../auth/mfa.ts";

describe("TOTP and recovery-code primitives", () => {
    afterEach(() => vi.unstubAllEnvs());

    it("encrypts and decrypts authenticator secrets with the configured key", () => {
        vi.stubEnv("MFA_ENCRYPTION_KEY", "b".repeat(64));
        const secret = createTotpSecret();
        const encrypted = encryptTotpSecret(secret);
        expect(encrypted).not.toContain(secret);
        expect(decryptTotpSecret(encrypted)).toBe(secret);
        expect(() => decryptTotpSecret(encrypted.slice(0, -2) + "xx")).toThrow();
    });

    it("rejects malformed or incorrect TOTP codes", () => {
        expect(verifyTotp("JBSWY3DPEHPK3PXP", "not-a-code")).toBe(false);
        expect(verifyTotp("JBSWY3DPEHPK3PXP", "000000")).toBe(false);
    });

    it("generates one-time recovery codes that can be stored as hashes", () => {
        const codes = generateRecoveryCodes();
        expect(codes).toHaveLength(8);
        expect(new Set(codes).size).toBe(8);
        expect(codes.every((code) => /^[a-f0-9]{16}$/.test(code))).toBe(true);
        expect(hashRecoveryCode(codes[0])).not.toBe(codes[0]);
        expect(hashRecoveryCode(codes[0])).toBe(hashRecoveryCode(codes[0].toUpperCase()));
    });
});
