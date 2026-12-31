import request from 'supertest';
import { beforeAll, beforeEach, describe, it, expect } from 'vitest';
import app from '../server.ts';
import { db } from '../db.ts';
import { authHeader } from './helpers.ts';

let auth: { Cookie: string; "X-CSRF-Token": string };
let ownerId: number;

beforeAll(async () => {
    auth = await authHeader();
});

beforeEach(async () => {
    await db.exec('DELETE FROM people');
    await db.run("DELETE FROM sqlite_sequence WHERE name IN ('people', 'pets')");
    const owner = await request(app).post('/api/persons').set(auth).send({ name: 'Grace', surname: 'Hopper', age: 85 });
    ownerId = owner.body.id;
});

async function addPet(pet: Record<string, unknown>) {
    return request(app).post('/api/pets').set(auth).send({ ownerId, ...pet });
}

describe('pets CRUD', () => {
    it('creates, reads, updates and deletes a pet', async () => {
        const created = await addPet({ name: 'Rex', species: 'dog', breed: 'Labrador', age: 3 });
        expect(created.status).toBe(201);
        expect(created.body).toMatchObject({ name: 'Rex', species: 'dog', ownerName: 'Grace Hopper' });

        const read = await request(app).get(`/api/pets/${created.body.id}`).set(auth);
        expect(read.status).toBe(200);
        expect(read.body.breed).toBe('Labrador');

        const updated = await request(app).put(`/api/pets/${created.body.id}`).set(auth).send({
            name: 'Rexy', species: 'dog', ownerId,
        });
        expect(updated.status).toBe(200);
        expect(updated.body.name).toBe('Rexy');
        expect(updated.body.breed).toBeNull();

        expect((await request(app).delete(`/api/pets/${created.body.id}`).set(auth)).status).toBe(200);
        expect((await request(app).delete(`/api/pets/${created.body.id}`).set(auth)).status).toBe(404);
    });

    it('stores extended profile details and enforces account-scoped microchip uniqueness', async () => {
        const created = await addPet({
            name: 'Pixel', species: 'cat', birthDate: '2020-05-10',
            birthDateEstimated: true, sex: 'female', neutered: true,
            microchipNumber: '985 121000123456', colour: 'Black and white',
            status: 'active', notes: 'Indoor cat'
        });
        expect(created.status).toBe(201);
        expect(created.body).toMatchObject({
            birthDate: '2020-05-10', birthDateEstimated: 1, sex: 'female',
            neutered: 1, microchipNumber: '985 121000123456',
            colour: 'Black and white', status: 'active', notes: 'Indoor cat'
        });

        const duplicate = await addPet({
            name: 'Milo', species: 'cat', microchipNumber: '985 121000123456'
        });
        expect(duplicate.status).toBe(409);

        const updated = await request(app).put(`/api/pets/${created.body.id}`).set(auth).send({
            name: 'Pixel', species: 'cat', ownerId, birthDate: '2020-05-10',
            sex: 'female', neutered: false, microchipNumber: '985121000123457',
            colour: 'Grey', status: 'rehomed', notes: 'New home'
        });
        expect(updated.status).toBe(200);
        expect(updated.body).toMatchObject({ neutered: 0, status: 'rehomed', colour: 'Grey' });
    });

    it('rejects invalid pet profile dates, sex, microchip and notes', async () => {
        expect((await addPet({ name: 'X', species: 'cat', birthDate: '2099-01-01' })).status).toBe(400);
        expect((await addPet({ name: 'X', species: 'cat', birthDate: '2025-02-30' })).status).toBe(400);
        expect((await addPet({ name: 'X', species: 'cat', sex: 'other' })).status).toBe(400);
        expect((await addPet({ name: 'X', species: 'cat', microchipNumber: 'bad/number' })).status).toBe(400);
        expect((await addPet({ name: 'X', species: 'cat', notes: 'n'.repeat(2001) })).status).toBe(400);
    });

    it('requires authentication for reads and writes', async () => {
        expect((await request(app).post('/api/pets').send({ name: 'X', species: 'cat', ownerId })).status).toBe(401);
        expect((await request(app).get('/api/pets')).status).toBe(401);
        expect((await request(app).get('/api/pets').set(auth)).status).toBe(200);
    });

    it('validates input and the owner', async () => {
        expect((await addPet({ name: ' ', species: 'dog' })).body.error).toBe('wrong name');
        expect((await addPet({ name: 'Rex', species: '' })).body.error).toBe('wrong species');
        expect((await addPet({ name: 'Rex', species: 'dog', age: -2 })).body.error).toBe('wrong age');
        expect((await addPet({ name: 'Rex', species: 'dog', ownerId: 999 })).body.error).toBe('wrong ownerId');
        expect((await request(app).get('/api/pets/abc').set(auth)).status).toBe(400);
        expect((await request(app).get('/api/pets/999').set(auth)).status).toBe(404);
    });
});

describe('pet filters', () => {
    beforeEach(async () => {
        await addPet({ name: 'Rex', species: 'Dog', age: 3 });
        await addPet({ name: 'Tom', species: 'cat', age: 9 });
        await addPet({ name: 'Rio', species: 'dog', age: 5 });
    });

    it('filters by species regardless of case, owner and age', async () => {
        expect((await request(app).get('/api/pets?species=DOG').set(auth)).body).toHaveLength(2);
        expect((await request(app).get(`/api/pets?ownerId=${ownerId}`).set(auth)).body).toHaveLength(3);
        expect((await request(app).get('/api/pets?minAge=4&maxAge=6').set(auth)).body.map((p: { name: string }) => p.name)).toEqual(['Rio']);
        expect((await request(app).get('/api/pets?q=hopper').set(auth)).body).toHaveLength(3);
    });

    it('rejects invalid pet search text', async () => {
        expect((await request(app).get('/api/pets').set(auth).query({ q: 'x'.repeat(201) })).status).toBe(400);
        expect((await request(app).get('/api/pets').set(auth).query({ q: 'bad\nquery' })).status).toBe(400);
        expect((await request(app).get('/api/pets').set(auth).query({ q: ['one', 'two'] })).status).toBe(400);
    });

    it('rejects invalid species filters', async () => {
        expect((await request(app).get('/api/pets').set(auth).query({ species: 's'.repeat(51) })).status).toBe(400);
        expect((await request(app).get('/api/pets').set(auth).query({ species: ['dog', 'cat'] })).status).toBe(400);
    });

    it('sorts, paginates and lists species', async () => {
        const page = await request(app).get('/api/pets?sort=age&order=desc&page=1&pageSize=2').set(auth);
        expect(page.body.map((p: { name: string }) => p.name)).toEqual(['Tom', 'Rio']);
        expect(page.headers['x-total-count']).toBe('3');

        const species = await request(app).get('/api/pets/species').set(auth);
        expect(species.body).toEqual(['cat', 'dog']);
    });

    it('lists the pets of one person and removes them when the person is deleted', async () => {
        const mine = await request(app).get(`/api/persons/${ownerId}/pets`).set(auth);
        expect(mine.body).toHaveLength(3);
        expect((await request(app).get('/api/persons/999/pets').set(auth)).status).toBe(404);

        await request(app).delete(`/api/persons/${ownerId}`).set(auth);
        expect((await request(app).get('/api/pets').set(auth)).body).toEqual([]);
    });
});
