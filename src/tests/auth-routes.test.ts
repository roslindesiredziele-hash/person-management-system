import request from 'supertest';
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { createHmac } from 'node:crypto';
import app from '../server.ts';

function getSetCookies(res: { headers: { 'set-cookie'?: string | string[] } }): string[] {
    const raw = res.headers['set-cookie'];
    return raw ? (Array.isArray(raw) ? raw : [raw]) : [];
}

function session(res: { headers: { 'set-cookie'?: string | string[] } }) {
    const setCookies = getSetCookies(res);
    const cookies = setCookies.map((value) => value.split(';', 1)[0]);
    const csrf = cookies.find((value) => value.startsWith('pms_csrf='))!.slice('pms_csrf='.length);
    return { Cookie: cookies.join('; '), 'X-CSRF-Token': decodeURIComponent(csrf) };
}

function base32Decode(secret: string): Buffer {
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
    let bits = 0, value = 0;
    const output: number[] = [];
    for (const char of secret) {
        value = (value << 5) | alphabet.indexOf(char);
        bits += 5;
        if (bits >= 8) { output.push((value >>> (bits - 8)) & 255); bits -= 8; }
    }
    return Buffer.from(output);
}

function currentTotp(secret: string, stepOffset = 0): string {
    const counter = Buffer.alloc(8);
    counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000) + stepOffset));
    const digest = createHmac('sha1', base32Decode(secret)).update(counter).digest();
    const offset = digest[digest.length - 1] & 15;
    const binary = ((digest[offset] & 127) << 24) | ((digest[offset + 1] & 255) << 16) |
        ((digest[offset + 2] & 255) << 8) | (digest[offset + 3] & 255);
    return String(binary % 1_000_000).padStart(6, '0');
}

describe('authentication', () => {
    beforeEach(async () => {
        const { db } = await import('../db.ts');
        await db.run('UPDATE rate_limit_buckets SET window_start = 0, hit_count = 0');
    });
    afterEach(() => vi.unstubAllEnvs());
    it('registers a user and sets an HttpOnly session cookie accepted by /me', async () => {
        const res = await request(app).post('/api/auth/register').send({ username: 'ada_l', password: 'analytical-engine' });
        expect(res.status).toBe(201);
        expect(res.body.user.username).toBe('ada_l');
        expect(res.body.token).toBeUndefined();

        const cookies = getSetCookies(res);
        expect(cookies.some((value) => value.startsWith('pms_session=') && /HttpOnly/i.test(value))).toBe(true);
        expect(cookies.some((value) => value.startsWith('pms_csrf='))).toBe(true);

        const me = await request(app).get('/api/auth/me').set(session(res));
        expect(me.status).toBe(200);
        expect(me.body.username).toBe('ada_l');
    });

    it('rejects weak credentials and duplicate usernames', async () => {
        expect((await request(app).post('/api/auth/register').send({ username: 'a', password: 'long-enough-password' })).status).toBe(400);
        expect((await request(app).post('/api/auth/register').send({ username: 'valid_name', password: 'short' })).status).toBe(400);

        await request(app).post('/api/auth/register').send({ username: 'Dup_User', password: 'long-enough-password' });
        const duplicate = await request(app).post('/api/auth/register').send({ username: 'dup_user', password: 'long-enough-password' });
        expect(duplicate.status).toBe(409);
    });

    it('returns a conflict when concurrent registrations race for the same username', async () => {
        const payload = { username: 'race_user', password: 'valid-password-1' };
        const [first, second] = await Promise.all([
            request(app).post('/api/auth/register').send(payload),
            request(app).post('/api/auth/register').send(payload),
        ]);
        expect([first.status, second.status].sort((a, b) => a - b)).toEqual([201, 409]);
    });

    it('logs in with the right password only', async () => {
        await request(app).post('/api/auth/register').send({ username: 'login_user', password: 'right-password-1' });
        const ok = await request(app).post('/api/auth/login').send({ username: 'login_user', password: 'right-password-1' });
        expect(ok.status).toBe(200);
        expect(ok.body.user.username).toBe('login_user');
        expect(ok.body.token).toBeUndefined();
        expect(getSetCookies(ok).some((value) => value.startsWith('pms_session='))).toBe(true);

        const wrong = await request(app).post('/api/auth/login').send({ username: 'login_user', password: 'wrong-password-1' });
        expect(wrong.status).toBe(401);
        const unknown = await request(app).post('/api/auth/login').send({ username: 'nobody_here', password: 'whatever-password' });
        expect(unknown.status).toBe(401);
        expect(unknown.body.error).toBe(wrong.body.error);
    });

    it('does not store the password in readable form', async () => {
        const { db } = await import('../db.ts');
        await request(app).post('/api/auth/register').send({ username: 'hash_check', password: 'plain-text-secret' });
        const row = await db.get<{ password_hash: string }>('SELECT password_hash FROM users WHERE username = ?', 'hash_check');
        expect(row?.password_hash.startsWith('scrypt$')).toBe(true);
        expect(row?.password_hash.includes('plain-text-secret')).toBe(false);
    });


    it('requires TOTP after password login once MFA is enabled', async () => {
        vi.stubEnv('MFA_ENCRYPTION_KEY', 'a'.repeat(64));
        const { authHeader } = await import('./helpers.ts');
        const auth = await authHeader('mfa_user');

        const setup = await request(app).post('/api/auth/mfa/setup').set(auth);
        expect(setup.status).toBe(200);
        const secret = setup.body.secret as string;
        const enabled = await request(app).post('/api/auth/mfa/enable').set(auth).send({ code: currentTotp(secret) });
        expect(enabled.status).toBe(200);
        expect(enabled.body.recoveryCodes).toHaveLength(8);

        const login = await request(app).post('/api/auth/login')
            .send({ username: 'mfa_user', password: 'correct horse battery' });
        expect(login.status).toBe(202);
        expect(login.body.mfaRequired).toBe(true);
        expect(getSetCookies(login)).toHaveLength(0);

        const verified = await request(app).post('/api/auth/mfa/verify')
            .send({ challengeId: login.body.challengeId, code: currentTotp(secret, 1) });
        expect(verified.status).toBe(200);
        expect(verified.body.user.username).toBe('mfa_user');
        expect(getSetCookies(verified).some((value) => value.startsWith('pms_session='))).toBe(true);
    });

    it('allows only one concurrent MFA enable operation', async () => {
        vi.stubEnv('MFA_ENCRYPTION_KEY', 'a'.repeat(64));
        const { authHeader } = await import('./helpers.ts');
        const auth = await authHeader('mfa_enable_race');
        const setup = await request(app).post('/api/auth/mfa/setup').set(auth);
        expect(setup.status).toBe(200);
        const code = currentTotp(setup.body.secret);
        const [first, second] = await Promise.all([
            request(app).post('/api/auth/mfa/enable').set(auth).send({ code }),
            request(app).post('/api/auth/mfa/enable').set(auth).send({ code })
        ]);
        const statuses = [first.status, second.status];
        expect(statuses.filter((status) => status === 200)).toHaveLength(1);
        expect(statuses.some((status) => status !== 200)).toBe(true);
    });

    it('rejects a session after its token version is revoked', async () => {
        const registration = await request(app).post('/api/auth/register')
            .send({ username: 'revoked_session', password: 'valid-password-1' });
        expect(registration.status).toBe(201);
        const auth = session(registration);
        const { db } = await import('../db.ts');
        await db.run("UPDATE users SET token_version = token_version + 1 WHERE username = ?", 'revoked_session');
        expect((await request(app).get('/api/auth/me').set(auth)).status).toBe(401);
    });

    it('allows a recovery code to be consumed by only one concurrent MFA login', async () => {
        vi.stubEnv('MFA_ENCRYPTION_KEY', 'a'.repeat(64));
        const { authHeader } = await import('./helpers.ts');
        const { db } = await import('../db.ts');
        const auth = await authHeader('mfa_race_user');
        const account = await db.get<{ id: number }>("SELECT id FROM users WHERE username = ?", 'mfa_race_user');
        const setup = await request(app).post('/api/auth/mfa/setup').set(auth);
        expect(setup.status).toBe(200);
        const enabled = await request(app).post('/api/auth/mfa/enable')
            .set(auth).send({ code: currentTotp(setup.body.secret) });
        expect(enabled.status).toBe(200);
        const recoveryCode = enabled.body.recoveryCodes[0] as string;

        await db.run(
            "INSERT INTO mfa_login_challenges (challenge_hash, user_id, expires_at) VALUES (?, ?, ?)",
            ['expired-challenge-test-hash', account!.id, Date.now() - 1]
        );
        const [loginA, loginB] = await Promise.all([
            request(app).post('/api/auth/login').send({ username: 'mfa_race_user', password: 'correct horse battery' }),
            request(app).post('/api/auth/login').send({ username: 'mfa_race_user', password: 'correct horse battery' })
        ]);
        expect(loginA.status).toBe(202);
        expect(loginB.status).toBe(202);
        expect(await db.get("SELECT challenge_hash FROM mfa_login_challenges WHERE challenge_hash = ?", 'expired-challenge-test-hash')).toBeUndefined();

        const [verifyA, verifyB] = await Promise.all([
            request(app).post('/api/auth/mfa/verify').send({ challengeId: loginA.body.challengeId, code: recoveryCode }),
            request(app).post('/api/auth/mfa/verify').send({ challengeId: loginB.body.challengeId, code: recoveryCode })
        ]);
        expect([verifyA.status, verifyB.status].sort((a, b) => a - b)).toEqual([200, 401]);
        const remaining = await db.get<{ mfa_recovery_hashes: string }>(
            "SELECT mfa_recovery_hashes FROM users WHERE username = ?", 'mfa_race_user'
        );
        expect(JSON.parse(remaining!.mfa_recovery_hashes)).toHaveLength(7);
    });

    it('rejects reuse of one TOTP counter across separate MFA challenges', async () => {
        vi.stubEnv('MFA_ENCRYPTION_KEY', 'a'.repeat(64));
        const { authHeader } = await import('./helpers.ts');
        const auth = await authHeader('mfa_totp_race');
        const setup = await request(app).post('/api/auth/mfa/setup').set(auth);
        expect(setup.status).toBe(200);
        const secret = setup.body.secret as string;
        const enabled = await request(app).post('/api/auth/mfa/enable')
            .set(auth).send({ code: currentTotp(secret) });
        expect(enabled.status).toBe(200);

        const [loginA, loginB] = await Promise.all([
            request(app).post('/api/auth/login').send({ username: 'mfa_totp_race', password: 'correct horse battery' }),
            request(app).post('/api/auth/login').send({ username: 'mfa_totp_race', password: 'correct horse battery' })
        ]);
        expect(loginA.status).toBe(202);
        expect(loginB.status).toBe(202);
        const code = currentTotp(secret, 1);
        const [verifyA, verifyB] = await Promise.all([
            request(app).post('/api/auth/mfa/verify').send({ challengeId: loginA.body.challengeId, code }),
            request(app).post('/api/auth/mfa/verify').send({ challengeId: loginB.body.challengeId, code })
        ]);
        expect([verifyA.status, verifyB.status].sort((a, b) => a - b)).toEqual([200, 401]);
    });

    it('does not allow an MFA login challenge to be reused', async () => {
        vi.stubEnv('MFA_ENCRYPTION_KEY', 'a'.repeat(64));
        const { authHeader } = await import('./helpers.ts');
        const auth = await authHeader('mfa_replay_user');
        const setup = await request(app).post('/api/auth/mfa/setup').set(auth);
        expect(setup.status).toBe(200);
        const enabled = await request(app).post('/api/auth/mfa/enable')
            .set(auth).send({ code: currentTotp(setup.body.secret) });
        expect(enabled.status).toBe(200);

        const login = await request(app).post('/api/auth/login')
            .send({ username: 'mfa_replay_user', password: 'correct horse battery' });
        expect(login.status).toBe(202);
        const payload = { challengeId: login.body.challengeId, code: currentTotp(setup.body.secret, 1) };
        expect((await request(app).post('/api/auth/mfa/verify').send(payload)).status).toBe(200);
        expect((await request(app).post('/api/auth/mfa/verify').send(payload)).status).toBe(401);
    });

    it('returns JSON errors for malformed and oversized JSON bodies', async () => {
        const malformed = await request(app).post('/api/auth/register')
            .set('Content-Type', 'application/json').send('{"username":');
        expect(malformed.status).toBe(400);
        expect(malformed.headers['content-type']).toContain('application/json');

        const oversizedBody = JSON.stringify({
            username: 'oversized_body',
            password: 'valid-password-1',
            extra: 'x'.repeat(17 * 1024)
        });
        const oversized = await request(app).post('/api/auth/register')
            .set('Content-Type', 'application/json').send(oversizedBody);
        expect(oversized.status).toBe(413);
        expect(oversized.body).toEqual({ error: 'request body too large' });
    });

    it('denies requests for static dotfiles', async () => {
        const response = await request(app).get('/.env');
        expect([403, 404]).toContain(response.status);
    });

    it('returns JSON for unknown API routes', async () => {
        const response = await request(app).get('/api/not-a-real-endpoint');
        expect(response.status).toBe(404);
        expect(response.headers['content-type']).toContain('application/json');
        expect(response.body).toEqual({ error: 'Not found' });
    });

    it('rejects explicit cross-origin login and registration attempts', async () => {
        const registration = await request(app).post('/api/auth/register')
            .set('Origin', 'https://attacker.example')
            .send({ username: 'cross_site', password: 'a-strong-password-123' });
        expect(registration.status).toBe(403);

        const login = await request(app).post('/api/auth/login')
            .set('Origin', 'https://attacker.example')
            .send({ username: 'tester', password: 'correct horse battery' });
        expect(login.status).toBe(403);
    });

    it('allows the configured local Angular development proxy origin', async () => {
        const response = await request(app).post('/api/auth/register')
            .set('Host', 'localhost:2000')
            .set('Origin', 'http://localhost:4200')
            .send({ username: 'local_proxy_user', password: 'a-strong-password-123' });
        expect(response.status).toBe(201);
    });

    it('applies restrictive security headers to API responses', async () => {
        const response = await request(app).get('/api/health');
        expect(response.status).toBe(200);
        expect(response.headers['x-content-type-options']).toBe('nosniff');
        expect(response.headers['x-frame-options']).toBe('DENY');
        expect(response.headers['content-security-policy']).toContain("default-src 'none'");
        expect(response.headers['content-security-policy']).toContain("form-action 'self'");
        expect(response.headers['cache-control']).toBe('no-store');
    });

    it('protects /me and rejects a missing session', async () => {
        expect((await request(app).get('/api/auth/me')).status).toBe(401);
    });

    it('requires CSRF proof for cookie-authenticated state changes', async () => {
        const registration = await request(app)
            .post('/api/auth/register')
            .send({ username: 'csrf_user', password: 'valid-password-1' });
        const auth = session(registration);

        expect((await request(app).post('/api/auth/logout').set({ Cookie: auth.Cookie })).status).toBe(403);
        expect((await request(app).post('/api/auth/logout').set(auth)).status).toBe(204);
        expect((await request(app).get('/api/auth/me').set({ Cookie: auth.Cookie })).status).toBe(401);
    });
});
