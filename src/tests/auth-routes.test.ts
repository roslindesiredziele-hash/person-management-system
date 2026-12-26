import request from 'supertest';
import { describe, it, expect } from 'vitest';
import app from '../server.ts';

describe('authentication', () => {
    it('registers a user and returns a token that /me accepts', async () => {
        const res = await request(app).post('/api/auth/register').send({ username: 'ada_l', password: 'analytical-engine' });
        expect(res.status).toBe(201);
        expect(res.body.user.username).toBe('ada_l');

        const me = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${res.body.token}`);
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
        expect(typeof ok.body.token).toBe('string');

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

    it('protects /me', async () => {
        expect((await request(app).get('/api/auth/me')).status).toBe(401);
    });

    it('rejects malformed Bearer headers but accepts case-insensitive schemes', async () => {
        const registration = await request(app)
            .post('/api/auth/register')
            .send({ username: 'header_user', password: 'valid-password-1' });
        expect(registration.status).toBe(201);

        const token = registration.body.token as string;
        const malformed = await request(app)
            .get('/api/auth/me')
            .set('Authorization', `Bearer ${token} extra`);
        expect(malformed.status).toBe(401);

        const valid = await request(app)
            .get('/api/auth/me')
            .set('Authorization', `bearer ${token}`);
        expect(valid.status).toBe(200);
    });
});
