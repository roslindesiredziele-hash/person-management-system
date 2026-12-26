import { describe, it, expect } from 'vitest';
import { hashPassword, signToken, verifyPassword, verifyToken } from '../auth/crypto.ts';

const SECRET = 'unit-test-secret-1234';

describe('password hashing', () => {
    it('verifies the right password and rejects others', async () => {
        const hash = await hashPassword('s3cret-passphrase');
        expect(hash.startsWith('scrypt$')).toBe(true);
        expect(await verifyPassword('s3cret-passphrase', hash)).toBe(true);
        expect(await verifyPassword('S3cret-passphrase', hash)).toBe(false);
        expect(await verifyPassword('anything', 'not-a-valid-hash')).toBe(false);
    });

    it('uses a fresh salt for every hash', async () => {
        expect(await hashPassword('same')).not.toBe(await hashPassword('same'));
    });
});

describe('tokens', () => {
    it('round-trips the claims', () => {
        const token = signToken({ sub: 7, username: 'ada' }, SECRET, 60);
        const payload = verifyToken(token, SECRET);
        expect(payload?.sub).toBe(7);
        expect(payload?.username).toBe('ada');
    });

    it('rejects a wrong secret, a tampered payload and an expired token', () => {
        const token = signToken({ sub: 7, username: 'ada' }, SECRET, 60, 1_000_000);
        expect(verifyToken(token, 'another-secret-5678', 1_000_000)).toBeNull();

        const [header, , signature] = token.split('.');
        const forged = Buffer.from(JSON.stringify({ sub: 1, username: 'admin', iat: 1000, exp: 9999999999 })).toString('base64url');
        expect(verifyToken(`${header}.${forged}.${signature}`, SECRET, 1_000_000)).toBeNull();

        expect(verifyToken(token, SECRET, 1_000_000 + 61_000)).toBeNull();
        expect(verifyToken('garbage', SECRET)).toBeNull();
    });
});
