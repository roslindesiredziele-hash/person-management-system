import { Router } from "express";
import type { Request, Response } from "express";
import type { PetDb } from "../models/pet_model.ts";
import { db } from "../db.ts";
import { requireAuth } from "../auth/middleware.ts";
import { parsePetInput } from "../validation.ts";
import {
    likePattern,
    parseId,
    parseOptionalInt,
    parsePaging,
    parseSort,
} from "../query.ts";

export const petRouter = Router();

const PET_FROM = `
    FROM pets JOIN people ON people.id = pets.owner_id`;

const PET_COLUMNS = `
    SELECT pets.id AS id, pets.name AS name, pets.species AS species, pets.breed AS breed, pets.age AS age,
           pets.owner_id AS ownerId, people.name || ' ' || people.surname AS ownerName`;

const SORT_COLUMNS = {
    id: 'pets.id',
    name: 'pets.name COLLATE NOCASE',
    species: 'pets.species COLLATE NOCASE',
    age: 'pets.age',
    owner: 'people.surname COLLATE NOCASE',
};

async function findPet(id: number): Promise<PetDb | undefined> {
    return db.get<PetDb>(`${PET_COLUMNS} ${PET_FROM} WHERE pets.id = ?`, id);
}

/**
 * GET /api/pets
 * Optional filters: q, species, ownerId, minAge, maxAge.
 * Optional sorting: sort=id|name|species|age|owner, order=asc|desc.
 * Optional pagination: page, pageSize (1-100); the total is returned in X-Total-Count.
 */
petRouter.get('/', async (req: Request, res: Response) => {
    const where: string[] = [];
    const params: (string | number)[] = [];

    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (q) {
        const pattern = likePattern(q);
        where.push(`(pets.name LIKE ? ESCAPE '\\' OR pets.species LIKE ? ESCAPE '\\' OR COALESCE(pets.breed, '') LIKE ? ESCAPE '\\' OR people.name || ' ' || people.surname LIKE ? ESCAPE '\\')`);
        params.push(pattern, pattern, pattern, pattern);
    }

    const species = typeof req.query.species === 'string' ? req.query.species.trim() : '';
    if (species) {
        where.push('pets.species = ? COLLATE NOCASE');
        params.push(species);
    }

    const ownerId = parseOptionalInt(req.query.ownerId, 'ownerId');
    const minAge = parseOptionalInt(req.query.minAge, 'minAge');
    const maxAge = parseOptionalInt(req.query.maxAge, 'maxAge');
    const sorting = parseSort(req.query, SORT_COLUMNS, 'id');
    const paging = parsePaging(req.query);

    if (!ownerId.ok || !minAge.ok || !maxAge.ok || !sorting.ok || !paging.ok) {
        const failed = [ownerId, minAge, maxAge, sorting, paging].find((result) => !result.ok);
        res.status(400).json({ error: failed && !failed.ok ? failed.error : 'wrong query' });
        return;
    }

    if (ownerId.value !== undefined) {
        where.push('pets.owner_id = ?');
        params.push(ownerId.value);
    }
    if (minAge.value !== undefined) {
        where.push('pets.age >= ?');
        params.push(minAge.value);
    }
    if (maxAge.value !== undefined) {
        where.push('pets.age <= ?');
        params.push(maxAge.value);
    }

    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const total = await db.get<{ count: number }>(`SELECT COUNT(*) AS count ${PET_FROM} ${whereSql}`, params);

    let sql = `${PET_COLUMNS} ${PET_FROM} ${whereSql} ORDER BY ${sorting.value.column} ${sorting.value.direction}, pets.id ASC`;
    const queryParams = [...params];
    if (paging.value) {
        sql += ' LIMIT ? OFFSET ?';
        queryParams.push(paging.value.pageSize, (paging.value.page - 1) * paging.value.pageSize);
        res.set('X-Page', String(paging.value.page));
        res.set('X-Page-Size', String(paging.value.pageSize));
    }

    res.set('X-Total-Count', String(total?.count ?? 0));
    res.json(await db.all<PetDb[]>(sql, queryParams));
});

// Distinct species, for filter drop-downs. Declared before '/:id'.
petRouter.get('/species', async (_req: Request, res: Response) => {
    const rows = await db.all<{ species: string }[]>(
        `SELECT DISTINCT LOWER(TRIM(species)) AS species
         FROM pets
         WHERE TRIM(species) <> ''
         ORDER BY species COLLATE NOCASE`
    );

    res.json(rows.map((row) => row.species));
});

petRouter.get('/:id', async (req: Request, res: Response) => {
    const id = parseId(req.params.id);
    if (id === null) {
        res.status(400).json({ error: `wrong id requested: ${req.params.id}` });
        return;
    }

    const pet = await findPet(id);
    if (!pet) {
        res.status(404).json({ error: `Pet with id ${id} not found` });
        return;
    }
    res.json(pet);
});

petRouter.post('/', requireAuth, async (req: Request, res: Response) => {
    const parsed = parsePetInput(req.body);
    if (!parsed.ok) {
        res.status(400).json({ error: parsed.error });
        return;
    }
    const { name, species, breed, age, ownerId } = parsed.value;

    const owner = await db.get<{ id: number }>('SELECT id FROM people WHERE id = ?', ownerId);
    if (!owner) {
        res.status(400).json({ error: 'wrong ownerId' });
        return;
    }

    const created = await db.get<{ id: number }>(
        'INSERT INTO pets (name, species, breed, age, owner_id) VALUES (?, ?, ?, ?, ?) RETURNING id',
        [name, species, breed, age, ownerId]
    );
    res.status(201).json(await findPet(created!.id));
});

petRouter.put('/:id', requireAuth, async (req: Request, res: Response) => {
    const id = parseId(req.params.id);
    if (id === null) {
        res.status(400).json({ error: `wrong id requested: ${req.params.id}` });
        return;
    }

    const parsed = parsePetInput(req.body);
    if (!parsed.ok) {
        res.status(400).json({ error: parsed.error });
        return;
    }
    const { name, species, breed, age, ownerId } = parsed.value;

    const owner = await db.get<{ id: number }>('SELECT id FROM people WHERE id = ?', ownerId);
    if (!owner) {
        res.status(400).json({ error: 'wrong ownerId' });
        return;
    }

    const result = await db.run(
        'UPDATE pets SET name = ?, species = ?, breed = ?, age = ?, owner_id = ? WHERE id = ?',
        [name, species, breed, age, ownerId, id]
    );
    if (result.changes === 0) {
        res.status(404).json({ error: `Pet with id ${id} not found` });
        return;
    }
    res.json(await findPet(id));
});

petRouter.delete('/:id', requireAuth, async (req: Request, res: Response) => {
    const id = parseId(req.params.id);
    if (id === null) {
        res.status(400).json({ error: `wrong id requested: ${req.params.id}` });
        return;
    }

    const result = await db.run('DELETE FROM pets WHERE id = ?', id);
    if (result.changes === 0) {
        res.status(404).json({ error: `Pet with id ${id} not found` });
        return;
    }
    res.status(200).json({ message: `Pet with id ${id} deleted successfully` });
});
