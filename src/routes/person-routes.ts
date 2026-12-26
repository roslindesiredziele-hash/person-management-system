import { Router } from "express";
import type { Request, Response } from "express";
import type { PersonDb } from "../models/person_model.ts";
import type { PetDb } from "../models/pet_model.ts";
import { db } from "../db.ts";
import { requireAuth } from "../auth/middleware.ts";
import { parsePersonInput } from "../validation.ts";
import {
    likePattern,
    parseId,
    parseOptionalBoolean,
    parseOptionalInt,
    parsePaging,
    parseSort,
} from "../query.ts";

export const personRouterDb = Router();

type PersonRow = PersonDb & { petCount: number };

const PERSON_SELECT = `
    SELECT people.id AS id, people.name AS name, people.surname AS surname, people.age AS age, people.pet AS pet,
           (SELECT COUNT(*) FROM pets WHERE pets.owner_id = people.id) AS petCount
    FROM people`;

const SORT_COLUMNS = {
    id: 'people.id',
    name: 'people.name COLLATE NOCASE',
    surname: 'people.surname COLLATE NOCASE',
    age: 'people.age',
};

/**
 * GET /api/persons
 * Optional filters: q, minAge, maxAge, hasPet=true|false.
 * Optional sorting: sort=id|name|surname|age, order=asc|desc.
 * Optional pagination: page, pageSize (1-100). The body is always an array;
 * the total number of matches is returned in the X-Total-Count header.
 */
personRouterDb.get('/', async (req: Request, res: Response) => {
    const where: string[] = [];
    const params: (string | number)[] = [];

    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (q) {
        const pattern = likePattern(q);
        where.push(`(people.name LIKE ? ESCAPE '\\' OR people.surname LIKE ? ESCAPE '\\' OR COALESCE(people.pet, '') LIKE ? ESCAPE '\\')`);
        params.push(pattern, pattern, pattern);
    }

    const minAge = parseOptionalInt(req.query.minAge, 'minAge');
    const maxAge = parseOptionalInt(req.query.maxAge, 'maxAge');
    const hasPet = parseOptionalBoolean(req.query.hasPet, 'hasPet');
    const sorting = parseSort(req.query, SORT_COLUMNS, 'id');
    const paging = parsePaging(req.query);

    if (!minAge.ok || !maxAge.ok || !hasPet.ok || !sorting.ok || !paging.ok) {
        const failed = [minAge, maxAge, hasPet, sorting, paging].find((result) => !result.ok);
        res.status(400).json({ error: failed && !failed.ok ? failed.error : 'wrong query' });
        return;
    }

    if (minAge.value !== undefined) {
        where.push('people.age >= ?');
        params.push(minAge.value);
    }
    if (maxAge.value !== undefined) {
        where.push('people.age <= ?');
        params.push(maxAge.value);
    }
    if (hasPet.value !== undefined) {
        const hasPetSql = `(COALESCE(people.pet, '') <> '' OR EXISTS (SELECT 1 FROM pets WHERE pets.owner_id = people.id))`;
        where.push(hasPet.value ? hasPetSql : `NOT ${hasPetSql}`);
    }

    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const total = await db.get<{ count: number }>(`SELECT COUNT(*) AS count FROM people ${whereSql}`, params);

    let sql = `${PERSON_SELECT} ${whereSql} ORDER BY ${sorting.value.column} ${sorting.value.direction}, people.id ASC`;
    const queryParams = [...params];
    if (paging.value) {
        sql += ' LIMIT ? OFFSET ?';
        queryParams.push(paging.value.pageSize, (paging.value.page - 1) * paging.value.pageSize);
        res.set('X-Page', String(paging.value.page));
        res.set('X-Page-Size', String(paging.value.pageSize));
    }

    res.set('X-Total-Count', String(total?.count ?? 0));
    res.json(await db.all<PersonRow[]>(sql, queryParams));
});

personRouterDb.get('/:id', async (req: Request, res: Response) => {
    const id = parseId(req.params.id);
    if (id === null) {
        res.status(400).json({ error: `wrong id requested: ${req.params.id}` });
        return;
    }

    const person = await db.get<PersonRow>(`${PERSON_SELECT} WHERE people.id = ?`, id);
    if (!person) {
        res.status(404).json({ error: `Person with id ${id} not found` });
        return;
    }
    res.json(person);
});

personRouterDb.get('/:id/pets', async (req: Request, res: Response) => {
    const id = parseId(req.params.id);
    if (id === null) {
        res.status(400).json({ error: `wrong id requested: ${req.params.id}` });
        return;
    }

    const owner = await db.get<{ id: number }>('SELECT id FROM people WHERE id = ?', id);
    if (!owner) {
        res.status(404).json({ error: `Person with id ${id} not found` });
        return;
    }

    res.json(await db.all<PetDb[]>(
        `SELECT pets.id AS id, pets.name AS name, pets.species AS species, pets.breed AS breed, pets.age AS age,
                pets.owner_id AS ownerId, people.name || ' ' || people.surname AS ownerName
         FROM pets JOIN people ON people.id = pets.owner_id
         WHERE pets.owner_id = ? ORDER BY pets.id`,
        id
    ));
});

personRouterDb.post('/', requireAuth, async (req: Request, res: Response) => {
    const parsed = parsePersonInput(req.body);
    if (!parsed.ok) {
        res.status(400).json({ error: parsed.error });
        return;
    }
    const { name, surname, age, pet } = parsed.value;

    const created = await db.get<PersonDb>(
        'INSERT INTO people (name, surname, age, pet) VALUES (?, ?, ?, ?) RETURNING id, name, surname, age, pet',
        [name, surname, age, pet]
    );
    res.status(201).json(created);
});

personRouterDb.put('/:id', requireAuth, async (req: Request, res: Response) => {
    const id = parseId(req.params.id);
    if (id === null) {
        res.status(400).json({ error: `wrong id requested: ${req.params.id}` });
        return;
    }

    const parsed = parsePersonInput(req.body);
    if (!parsed.ok) {
        res.status(400).json({ error: parsed.error });
        return;
    }
    const { name, surname, age, pet } = parsed.value;

    const updated = await db.get<PersonDb>(
        'UPDATE people SET name = ?, surname = ?, age = ?, pet = ? WHERE id = ? RETURNING id, name, surname, age, pet',
        [name, surname, age, pet, id]
    );
    if (!updated) {
        res.status(404).json({ error: `Person with id ${id} not found` });
        return;
    }
    res.json(updated);
});

personRouterDb.delete('/:id', requireAuth, async (req: Request, res: Response) => {
    const id = parseId(req.params.id);
    if (id === null) {
        res.status(400).json({ error: `wrong id requested: ${req.params.id}` });
        return;
    }

    const result = await db.run('DELETE FROM people WHERE id = ?', id);
    if (result.changes === 0) {
        res.status(404).json({ error: `Person with id ${id} not found` });
        return;
    }
    res.status(200).json({ message: `Person with id ${id} deleted successfully` });
});

// Removes every person (and, through the foreign key, every pet) and resets the id counters.
personRouterDb.delete('/', requireAuth, async (_req: Request, res: Response) => {
    await db.run('DELETE FROM people');
    await db.run("DELETE FROM sqlite_sequence WHERE name IN ('people', 'pets')");
    res.status(200).json({ message: 'All persons deleted successfully' });
});
