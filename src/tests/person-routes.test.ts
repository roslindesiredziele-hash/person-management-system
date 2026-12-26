import request from 'supertest';
import { beforeAll, beforeEach, describe, it, expect } from 'vitest';
import app from '../server.ts';
import { db } from '../db.ts';
import { authHeader } from './helpers.ts';

let auth: { Authorization: string };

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
        const res = await request(app).get('/api/persons');
        expect(res.status).toBe(200);
        expect(res.body).toEqual([]);
        expect(res.headers['x-total-count']).toBe('0');
    });

    it('filters by text, age range and pet', async () => {
        await addPerson({ name: 'Ada', surname: 'Lovelace', age: 36, pet: 'cat' });
        await addPerson({ name: 'Grace', surname: 'Hopper', age: 85 });
        await addPerson({ name: 'Linus', surname: 'Torvalds', age: 55 });

        expect((await request(app).get('/api/persons?q=hop')).body.map((p: { name: string }) => p.name)).toEqual(['Grace']);
        expect((await request(app).get('/api/persons?minAge=40&maxAge=60')).body.map((p: { name: string }) => p.name)).toEqual(['Linus']);
        expect((await request(app).get('/api/persons?hasPet=true')).body.map((p: { name: string }) => p.name)).toEqual(['Ada']);
        expect((await request(app).get('/api/persons?hasPet=false')).body).toHaveLength(2);
    });

    it('treats % and _ in the search text literally', async () => {
        await addPerson({ name: 'Ann', surname: '100%', age: 30 });
        await addPerson({ name: 'Bob', surname: 'Smith', age: 31 });

        const res = await request(app).get('/api/persons').query({ q: '%' });
        expect(res.body.map((p: { name: string }) => p.name)).toEqual(['Ann']);
    });

    it('sorts and paginates, reporting the total in a header', async () => {
        for (let i = 1; i <= 5; i++) {
            await addPerson({ name: `Person${i}`, surname: 'Example', age: 20 + i });
        }

        const res = await request(app).get('/api/persons?sort=age&order=desc&page=2&pageSize=2');
        expect(res.status).toBe(200);
        expect(res.body.map((p: { age: number }) => p.age)).toEqual([23, 22]);
        expect(res.headers['x-total-count']).toBe('5');
        expect(res.headers['x-page']).toBe('2');
    });

    it('rejects invalid query parameters', async () => {
        expect((await request(app).get('/api/persons?sort=password')).status).toBe(400);
        expect((await request(app).get('/api/persons?pageSize=1000')).status).toBe(400);
        expect((await request(app).get('/api/persons?minAge=abc')).status).toBe(400);
        expect((await request(app).get('/api/persons?hasPet=maybe')).status).toBe(400);
    });

    it('reports how many pets each person owns', async () => {
        const owner = await addPerson({ name: 'Owner', surname: 'One', age: 40 });
        await request(app).post('/api/pets').set(auth).send({ name: 'Rex', species: 'dog', ownerId: owner.id });

        const res = await request(app).get(`/api/persons/${owner.id}`);
        expect(res.body.petCount).toBe(1);
    });
});

describe('write access', () => {
    it('requires authentication to create, update or delete', async () => {
        const person = { name: 'No', surname: 'Token', age: 20 };
        expect((await request(app).post('/api/persons').send(person)).status).toBe(401);
        expect((await request(app).put('/api/persons/1').send(person)).status).toBe(401);
        expect((await request(app).delete('/api/persons/1')).status).toBe(401);
        expect((await request(app).delete('/api/persons')).status).toBe(401);
        expect((await request(app).post('/api/persons').set('Authorization', 'Bearer not-a-token').send(person)).status).toBe(401);
    });
});

it('creates and retrieves a person', async () => {
    const create = await request(app).post('/api/persons').set(auth).send({
        name: 'Test', surname: 'User', age: 20,
    });
    expect(create.status).toBe(201);
    expect(create.body.name).toBe('Test');

    const res = await request(app).get(`/api/persons/${create.body.id}`);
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

it('clears all people and resets the generated ID sequence', async () => {
    await addPerson({ name: 'First', surname: 'Person', age: 20 });
    await addPerson({ name: 'Second', surname: 'Person', age: 21 });

    const clear = await request(app).delete('/api/persons').set(auth);
    expect(clear.status).toBe(200);
    expect((await request(app).get('/api/persons')).body).toEqual([]);

    const next = await request(app).post('/api/persons').set(auth).send({
        name: 'New', surname: 'First', age: 22,
    });
    expect(next.body.id).toBe(1);
});

it('rejects invalid person data', async () => {
    const res = await request(app).post('/api/persons').set(auth).send({
        name: '   ', surname: 'User', age: -1,
    });
    expect(res.status).toBe(400);
});
