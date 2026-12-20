import request from 'supertest';
import { beforeEach, describe, it, expect } from 'vitest';
import app from '../server.ts';
import { db } from '../db.ts';

beforeEach(async () => {
    await db.exec('DELETE FROM people');
    await db.run("DELETE FROM sqlite_sequence WHERE name = ?", 'people');
});

describe('GET /api/persons', () => {
    it('returns an empty list for a clean test database', async () => {
        const res = await request(app).get('/api/persons');
        expect(res.status).toBe(200);
        expect(res.body).toEqual([]);
    });
});

it('creates and retrieves a person', async () => {
    const create = await request(app).post('/api/persons').send({
        name: 'Test', surname: 'User', age: 20,
    });
    expect(create.status).toBe(201);
    expect(create.body.name).toBe('Test');

    const res = await request(app).get(`/api/persons/${create.body.id}`);
    expect(res.status).toBe(200);
    expect(res.body.id).toBe(create.body.id);
});

it('updates a person', async () => {
    const create = await request(app).post('/api/persons').send({
        name: 'Old', surname: 'Name', age: 20,
    });
    const res = await request(app).put(`/api/persons/${create.body.id}`).send({
        name: 'New', surname: 'Name', age: 30,
    });
    expect(res.status).toBe(200);
    expect(res.body.name).toBe('New');
    expect(res.body.age).toBe(30);
});

it('deletes a person and returns 404 when deleting it again', async () => {
    const create = await request(app).post('/api/persons').send({
        name: 'Delete', surname: 'Me', age: 22,
    });
    const id = create.body.id;

    expect((await request(app).delete(`/api/persons/${id}`)).status).toBe(200);
    expect((await request(app).delete(`/api/persons/${id}`)).status).toBe(404);
});

it('clears all people and resets the generated ID sequence', async () => {
    await request(app).post('/api/persons').send({ name: 'First', surname: 'Person', age: 20 });
    await request(app).post('/api/persons').send({ name: 'Second', surname: 'Person', age: 21 });

    const clear = await request(app).delete('/api/persons');
    expect(clear.status).toBe(200);
    expect((await request(app).get('/api/persons')).body).toEqual([]);

    const next = await request(app).post('/api/persons').send({
        name: 'New', surname: 'First', age: 22,
    });
    expect(next.body.id).toBe(1);
});

it('rejects invalid person data', async () => {
    const res = await request(app).post('/api/persons').send({
        name: '   ', surname: 'User', age: -1,
    });
    expect(res.status).toBe(400);
});
