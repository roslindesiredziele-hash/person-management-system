import { Router } from "express";
import type { Request, Response } from "express";
import type { PersonDb } from "../models/person_model.ts";
import type { PetDb } from "../models/pet_model.ts";
import { db } from "../db.ts";
import { requireAdmin, requireAuth } from "../auth/middleware.ts";
import { parsePersonInput, parseSearchText } from "../validation.ts";
import { writeAuditLog } from "../security/audit.ts";
import { removeStoredPetDocuments } from "./household-routes.ts";
import { toCsv } from "../security/export-safety.ts";
import {
    likePattern, parseId, parseOptionalBoolean, parseOptionalInt, parsePaging, parseSort
} from "../query.ts";

export const personRouterDb = Router();
personRouterDb.use(requireAuth);

type PersonRow = PersonDb & { petCount: number };
type SessionUser = { id: number; role: "user" | "admin" };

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

function ownerScope(user: SessionUser, table = "people"): { sql: string; params: (number | string)[] } {
    return { sql: `(${table}.created_by = ? OR ? = 'admin')`, params: [user.id, user.role] };
}

personRouterDb.get('/', async (req: Request, res: Response) => {
    const user = res.locals.user as SessionUser;
    const where: string[] = [];
    const scope = ownerScope(user);
    where.push(scope.sql);
    const params: (string | number)[] = [...scope.params];

    const search = parseSearchText(req.query.q);
    if (!search.ok) {
        res.status(400).json({ error: search.error });
        return;
    }

    const q = search.value;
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

    if (minAge.value !== undefined) { where.push('people.age >= ?'); params.push(minAge.value); }
    if (maxAge.value !== undefined) { where.push('people.age <= ?'); params.push(maxAge.value); }
    if (hasPet.value !== undefined) {
        const hasPetSql = `(COALESCE(people.pet, '') <> '' OR EXISTS (SELECT 1 FROM pets WHERE pets.owner_id = people.id))`;
        where.push(hasPet.value ? hasPetSql : `NOT ${hasPetSql}`);
    }

    const whereSql = `WHERE ${where.join(' AND ')}`;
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

personRouterDb.get('/export.csv', async (_req: Request, res: Response) => {
    const user = res.locals.user as SessionUser;
    const rows = await db.all<{ id: number; name: string; surname: string; age: number; pet: string | null }[]>(
        "SELECT id, name, surname, age, pet FROM people WHERE created_by = ? OR ? = 'admin' ORDER BY id",
        [user.id, user.role]
    );
    const csv = toCsv([
        ["id", "name", "surname", "age", "pet"],
        ...rows.map((row) => [row.id, row.name, row.surname, row.age, row.pet])
    ]);
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.attachment("people.csv").send(csv);
});

personRouterDb.get('/:id', async (req: Request, res: Response) => {
    const id = parseId(req.params.id);
    if (id === null) { res.status(400).json({ error: 'wrong id' }); return; }
    const user = res.locals.user as SessionUser;
    const scope = ownerScope(user);
    const person = await db.get<PersonRow>(
        `${PERSON_SELECT} WHERE people.id = ? AND ${scope.sql}`,
        [id, ...scope.params]
    );
    if (!person) { res.status(404).json({ error: 'Person not found' }); return; }
    res.json(person);
});

personRouterDb.get('/:id/pets', async (req: Request, res: Response) => {
    const id = parseId(req.params.id);
    if (id === null) { res.status(400).json({ error: 'wrong id' }); return; }
    const user = res.locals.user as SessionUser;
    const person = await db.get<{ id: number }>(
        "SELECT id FROM people WHERE id = ? AND (created_by = ? OR ? = 'admin')",
        [id, user.id, user.role]
    );
    if (!person) { res.status(404).json({ error: 'Person not found' }); return; }
    res.json(await db.all<PetDb[]>(
        `SELECT pets.id AS id, pets.name AS name, pets.species AS species, pets.breed AS breed, pets.age AS age,
                pets.owner_id AS ownerId, people.name || ' ' || people.surname AS ownerName
         FROM pets JOIN people ON people.id = pets.owner_id
         WHERE pets.owner_id = ? AND (pets.created_by = ? OR ? = 'admin') ORDER BY pets.id`,
        [id, user.id, user.role]
    ));
});

personRouterDb.post('/', async (req: Request, res: Response) => {
    const parsed = parsePersonInput(req.body);
    if (!parsed.ok) { res.status(400).json({ error: parsed.error }); return; }
    const user = res.locals.user as SessionUser;
    const { name, surname, age, pet } = parsed.value;
    const created = await db.get<PersonDb>(
        'INSERT INTO people (name, surname, age, pet, created_by) VALUES (?, ?, ?, ?, ?) RETURNING id, name, surname, age, pet',
        [name, surname, age, pet, user.id]
    );
    await writeAuditLog(user.id, "person.create", "person", created!.id, {}, req.ip ?? null);
    res.status(201).json(created);
});

personRouterDb.put('/:id', async (req: Request, res: Response) => {
    const id = parseId(req.params.id);
    if (id === null) { res.status(400).json({ error: 'wrong id' }); return; }
    const parsed = parsePersonInput(req.body);
    if (!parsed.ok) { res.status(400).json({ error: parsed.error }); return; }
    const user = res.locals.user as SessionUser;
    const { name, surname, age, pet } = parsed.value;
    const updated = await db.get<PersonDb>(
        `UPDATE people SET name = ?, surname = ?, age = ?, pet = ?
         WHERE id = ? AND (created_by = ? OR ? = 'admin')
         RETURNING id, name, surname, age, pet`,
        [name, surname, age, pet, id, user.id, user.role]
    );
    if (!updated) { res.status(404).json({ error: 'Person not found' }); return; }
    await writeAuditLog(user.id, "person.update", "person", id, {}, req.ip ?? null);
    res.json(updated);
});

personRouterDb.delete('/:id', async (req: Request, res: Response) => {
    const id = parseId(req.params.id);
    if (id === null) { res.status(400).json({ error: 'wrong id' }); return; }
    const user = res.locals.user as SessionUser;
    let transactionOpen = false;
    let documentKeys: string[] = [];
    try {
        // Serialize the ownership check and cascading delete so another account
        // cannot attach a pet between the check and the DELETE.
        await db.exec("BEGIN IMMEDIATE");
        transactionOpen = true;
        const person = await db.get<{ id: number; created_by: number }>(
            "SELECT id, created_by FROM people WHERE id = ? AND (created_by = ? OR ? = 'admin')",
            [id, user.id, user.role]
        );
        if (!person) {
            await db.exec("ROLLBACK");
            transactionOpen = false;
            res.status(404).json({ error: 'Person not found' });
            return;
        }
        const foreignPets = await db.get<{ count: number }>(
            "SELECT COUNT(*) AS count FROM pets WHERE owner_id = ? AND created_by <> ?",
            [id, person.created_by]
        );
        if ((foreignPets?.count ?? 0) > 0) {
            await db.exec("ROLLBACK");
            transactionOpen = false;
            res.status(409).json({ error: 'Person cannot be deleted while linked pets belong to another account' });
            return;
        }
        const documents = await db.all<{ storage_key: string }[]>(
            "SELECT d.storage_key FROM pet_documents d JOIN pets p ON p.id = d.pet_id WHERE p.owner_id = ?",
            id
        );
        documentKeys = documents.map(document => document.storage_key);
        const result = await db.run(
            "DELETE FROM people WHERE id = ? AND (created_by = ? OR ? = 'admin')",
            [id, user.id, user.role]
        );
        if (result.changes === 0) {
            await db.exec("ROLLBACK");
            transactionOpen = false;
            res.status(404).json({ error: 'Person not found' });
            return;
        }
        await db.exec("COMMIT");
        transactionOpen = false;
    } catch (error) {
        if (transactionOpen) await db.exec("ROLLBACK");
        throw error;
    }
    await removeStoredPetDocuments(documentKeys).catch(error => console.error("Person document cleanup failed", error));
    await writeAuditLog(user.id, "person.delete", "person", id, {}, req.ip ?? null);
    res.status(200).json({ message: `Person with id ${id} deleted successfully` });
});

/** Explicit ownership transfer is an administrator-only operation. */
personRouterDb.patch('/:id/ownership', requireAdmin, async (req: Request, res: Response) => {
    const id = parseId(req.params.id);
    const newOwnerId = req.body?.newOwnerId;
    if (id === null || !Number.isSafeInteger(newOwnerId) || newOwnerId <= 0) {
        res.status(400).json({ error: 'Invalid person or newOwnerId' });
        return;
    }
    const target = await db.get<{ id: number }>("SELECT id FROM users WHERE id = ?", newOwnerId);
    if (!target) { res.status(400).json({ error: 'Target account not found' }); return; }
    const user = res.locals.user as SessionUser;
    const result = await db.run("UPDATE people SET created_by = ? WHERE id = ?", [newOwnerId, id]);
    if (result.changes === 0) { res.status(404).json({ error: 'Person not found' }); return; }
    await writeAuditLog(user.id, "person.transfer", "person", id, { newOwnerId }, req.ip ?? null);
    res.status(204).end();
});
