import request from 'supertest';
import { beforeAll, beforeEach, describe, it, expect } from 'vitest';
import app from '../server.ts';
import { db } from '../db.ts';
import { authHeader } from './helpers.ts';

let auth: { Cookie: string; "X-CSRF-Token": string };

beforeAll(async () => {
    auth = await authHeader();
});

beforeEach(async () => {
    await db.exec('DELETE FROM people');
    await db.run("DELETE FROM sqlite_sequence WHERE name IN ('people', 'pets')");
});

async function addPerson(person: { name: string; surname: string; age: number; pet?: string }) {
    const res = await request(app).post('/api/persons').set(auth).send(person);
    return res.body;
}

describe('GET /api/persons', () => {
    it('returns an empty list for a clean test database', async () => {
        const res = await request(app).get('/api/persons').set(auth);
        expect(res.status).toBe(200);
        expect(res.body).toEqual([]);
        expect(res.headers['x-total-count']).toBe('0');
    });

    it('creates and updates owner/contact details', async () => {
        const created = await request(app).post('/api/persons').set(auth).send({
            name: 'Dr', surname: 'Who', age: 40, contactRole: 'vet',
            phone: '+48 123 456 789', email: 'vet@example.org'
        });
        expect(created.status).toBe(201);
        expect(created.body).toMatchObject({
            contactRole: 'vet', phone: '+48 123 456 789', email: 'vet@example.org'
        });
        const updated = await request(app).put(`/api/persons/${created.body.id}`).set(auth).send({
            name: 'Dr', surname: 'Who', age: 41, contactRole: 'emergency',
            phone: null, email: 'emergency@example.org'
        });
        expect(updated.status).toBe(200);
        expect(updated.body).toMatchObject({
            contactRole: 'emergency', phone: null, email: 'emergency@example.org'
        });
    });

    it('rejects invalid contact role, phone and email values', async () => {
        expect((await request(app).post('/api/persons').set(auth).send({
            name: 'A', surname: 'B', age: 20, contactRole: 'admin'
        })).status).toBe(400);
        expect((await request(app).post('/api/persons').set(auth).send({
            name: 'A', surname: 'B', age: 20, phone: 'tel:123'
        })).status).toBe(400);
        expect((await request(app).post('/api/persons').set(auth).send({
            name: 'A', surname: 'B', age: 20, email: 'invalid'
        })).status).toBe(400);
    });

    it('filters by text, age range and pet', async () => {
        await addPerson({ name: 'Ada', surname: 'Lovelace', age: 36, pet: 'cat' });
        await addPerson({ name: 'Grace', surname: 'Hopper', age: 85 });
        await addPerson({ name: 'Linus', surname: 'Torvalds', age: 55 });

        expect((await request(app).get('/api/persons?q=hop').set(auth)).body.map((p: { name: string }) => p.name)).toEqual(['Grace']);
        expect((await request(app).get('/api/persons?minAge=40&maxAge=60').set(auth)).body.map((p: { name: string }) => p.name)).toEqual(['Linus']);
        expect((await request(app).get('/api/persons?hasPet=true').set(auth)).body.map((p: { name: string }) => p.name)).toEqual(['Ada']);
        expect((await request(app).get('/api/persons?hasPet=false').set(auth)).body).toHaveLength(2);
    });

    it('treats % and _ in the search text literally', async () => {
        await addPerson({ name: 'Ann', surname: '100%', age: 30 });
        await addPerson({ name: 'Bob', surname: 'Smith', age: 31 });

        const res = await request(app).get('/api/persons').set(auth).query({ q: '%' });
        expect(res.body.map((p: { name: string }) => p.name)).toEqual(['Ann']);
    });

    it('rejects invalid search text and accepts the maximum search length', async () => {
        expect((await request(app).get('/api/persons').set(auth).query({ q: 'x'.repeat(201) })).status).toBe(400);
        expect((await request(app).get('/api/persons').set(auth).query({ q: 'bad\nquery' })).status).toBe(400);
        expect((await request(app).get('/api/persons').set(auth).query({ q: ['one', 'two'] })).status).toBe(400);
        expect((await request(app).get('/api/persons').set(auth).query({ q: 'x'.repeat(200) })).status).toBe(200);
    });

    it('sorts and paginates, reporting the total in a header', async () => {
        for (let i = 1; i <= 5; i++) {
            await addPerson({ name: `Person${i}`, surname: 'Example', age: 20 + i });
        }

        const res = await request(app).get('/api/persons?sort=age&order=desc&page=2&pageSize=2').set(auth);
        expect(res.status).toBe(200);
        expect(res.body.map((p: { age: number }) => p.age)).toEqual([23, 22]);
        expect(res.headers['x-total-count']).toBe('5');
        expect(res.headers['x-page']).toBe('2');
    });

    it('rejects invalid query parameters', async () => {
        expect((await request(app).get('/api/persons?sort=password').set(auth)).status).toBe(400);
        expect((await request(app).get('/api/persons?pageSize=1000').set(auth)).status).toBe(400);
        expect((await request(app).get('/api/persons?minAge=abc').set(auth)).status).toBe(400);
        expect((await request(app).get('/api/persons?hasPet=maybe').set(auth)).status).toBe(400);
    });

    it('reports how many pets each person owns', async () => {
        const owner = await addPerson({ name: 'Owner', surname: 'One', age: 40 });
        await request(app).post('/api/pets').set(auth).send({ name: 'Rex', species: 'dog', ownerId: owner.id });

        const res = await request(app).get(`/api/persons/${owner.id}`).set(auth);
        expect(res.body.petCount).toBe(1);
    });
});

describe('write access', () => {
    it('requires authentication to create, update or delete', async () => {
        const person = { name: 'No', surname: 'Token', age: 20 };
        expect((await request(app).post('/api/persons').send(person)).status).toBe(401);
        expect((await request(app).put('/api/persons/1').send(person)).status).toBe(401);
        expect((await request(app).delete('/api/persons/1')).status).toBe(401);
        expect((await request(app).post('/api/persons').set('Authorization', 'Bearer not-a-token').send(person)).status).toBe(401);
    });
});

it('creates and retrieves a person', async () => {
    const create = await request(app).post('/api/persons').set(auth).send({
        name: 'Test', surname: 'User', age: 20,
    });
    expect(create.status).toBe(201);
    expect(create.body.name).toBe('Test');

    const res = await request(app).get(`/api/persons/${create.body.id}`).set(auth);
    expect(res.status).toBe(200);
    expect(res.body.id).toBe(create.body.id);
});

it('updates a person', async () => {
    const create = await request(app).post('/api/persons').set(auth).send({
        name: 'Old', surname: 'Name', age: 20,
    });
    const res = await request(app).put(`/api/persons/${create.body.id}`).set(auth).send({
        name: 'New', surname: 'Name', age: 30,
    });
    expect(res.status).toBe(200);
    expect(res.body.name).toBe('New');
    expect(res.body.age).toBe(30);
});

it('deletes a person and returns 404 when deleting it again', async () => {
    const create = await request(app).post('/api/persons').set(auth).send({
        name: 'Delete', surname: 'Me', age: 22,
    });
    const id = create.body.id;

    expect((await request(app).delete(`/api/persons/${id}`).set(auth)).status).toBe(200);
    expect((await request(app).delete(`/api/persons/${id}`).set(auth)).status).toBe(404);
});


it('rejects invalid person data', async () => {
    const res = await request(app).post('/api/persons').set(auth).send({
        name: '   ', surname: 'User', age: -1,
    });
    expect(res.status).toBe(400);
});

it('does not expose a collection-wide delete endpoint', async () => {
    await addPerson({ name: 'Keep', surname: 'This', age: 30 });

    const response = await request(app).delete('/api/persons').set(auth);
    expect(response.status).toBe(404);

    const remaining = await request(app).get('/api/persons').set(auth);
    expect(remaining.body).toHaveLength(1);
    expect(remaining.body[0].name).toBe('Keep');
});


describe('record ownership and audit', () => {
    it('isolates person records between accounts', async () => {
        const secondAuth = await authHeader('second_user');
        await addPerson({ name: 'PrivateOne', surname: 'Owner', age: 30 });
        await request(app).post('/api/persons').set(secondAuth).send({
            name: 'PrivateTwo', surname: 'Owner', age: 31
        });

        const firstList = await request(app).get('/api/persons').set(auth);
        const secondList = await request(app).get('/api/persons').set(secondAuth);
        expect(firstList.body.map((person: { name: string }) => person.name)).toEqual(['PrivateOne']);
        expect(secondList.body.map((person: { name: string }) => person.name)).toEqual(['PrivateTwo']);
    });

    it('audits record creation without storing submitted record contents', async () => {
        await addPerson({ name: 'Audited', surname: 'Person', age: 40 });
        const row = await db.get<{ action: string; metadata_json: string }>(
            "SELECT action, metadata_json FROM audit_log WHERE action = 'person.create' ORDER BY id DESC LIMIT 1"
        );
        expect(row?.action).toBe('person.create');
        expect(row?.metadata_json).toBe('{}');
    });

    it('allows only an administrator to transfer record ownership', async () => {
        const secondAuth = await authHeader('transfer_target');
        const created = await addPerson({ name: 'Transfer', surname: 'Me', age: 25 });
        const target = await db.get<{ id: number }>("SELECT id FROM users WHERE username = 'transfer_target'");
        await db.run("UPDATE users SET role = 'admin', token_version = token_version + 1 WHERE username = 'tester'");
        const adminAuth = await authHeader('tester');
        await db.run("UPDATE users SET mfa_enabled = 1 WHERE username = 'tester'");

        const denied = await request(app).patch(`/api/persons/${created.id}/ownership`)
            .set(secondAuth).send({ newOwnerId: target!.id });
        expect(denied.status).toBe(403);

        const adminMe = await request(app).get('/api/auth/me').set(adminAuth);
        expect(adminMe.body.role).toBe('admin');
        expect(adminMe.body.mfaEnabled).toBe(true);

        const auditDenied = await request(app).get('/api/auth/audit').set(secondAuth);
        expect(auditDenied.status).toBe(403);
        const auditAllowed = await request(app).get('/api/auth/audit').set(adminAuth);
        expect(auditAllowed.status).toBe(200);
        expect(auditAllowed.body.some((event: { action: string }) => event.action === 'person.create')).toBe(true);

        const transferred = await request(app).patch(`/api/persons/${created.id}/ownership`)
            .set(adminAuth).send({ newOwnerId: target!.id });
        expect(transferred.status).toBe(204);

        const visibleToTarget = await request(app).get(`/api/persons/${created.id}`).set(secondAuth);
        expect(visibleToTarget.status).toBe(200);
    });
});


it('exports visible people and neutralizes spreadsheet formulas', async () => {
    const exportAuth = await authHeader('csv_exporter');
    await request(app).post('/api/persons').set(exportAuth).send({
        name: '=HYPERLINK("https://evil.test")', surname: 'Formula', age: 30
    });
    const response = await request(app).get('/api/persons/export.csv').set(exportAuth);
    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toContain('text/csv');
    expect(response.text).toContain("'=HYPERLINK");
});
