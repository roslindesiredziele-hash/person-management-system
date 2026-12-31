import { Router } from "express";
import type { Request, Response } from "express";
import type { PetDb } from "../models/pet_model.ts";
import { db } from "../db.ts";
import { requireAdmin, requireAuth } from "../auth/middleware.ts";
import { parsePetInput, parseSearchText, parseSpeciesFilter } from "../validation.ts";
import { writeAuditLog } from "../security/audit.ts";
import { toCsv } from "../security/export-safety.ts";
import { removeStoredPetDocuments } from "./household-routes.ts";
import { likePattern, parseId, parseOptionalInt, parsePaging, parseSort } from "../query.ts";

export const petRouter = Router();
petRouter.use(requireAuth);

type SessionUser = { id: number; role: "user" | "admin" };

const PET_FROM = "FROM pets JOIN people ON people.id = pets.owner_id";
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

async function petAccess(id: number, user: SessionUser, write = false): Promise<"owner" | "editor" | "viewer" | null> {
    const pet = await db.get<{ created_by: number }>("SELECT created_by FROM pets WHERE id = ?", id);
    if (!pet) return null;
    if (user.role === "admin" || pet.created_by === user.id) return "owner";
    const member = await db.get<{ role: "editor" | "viewer" }>(
        "SELECT role FROM pet_household_members WHERE pet_id = ? AND user_id = ? AND revoked_at IS NULL",
        [id, user.id]
    );
    if (!member || (write && member.role !== "editor")) return null;
    return member.role;
}

async function findPet(id: number, user: SessionUser): Promise<PetDb | undefined> {
    return db.get<PetDb>(
        `${PET_COLUMNS} ${PET_FROM} WHERE pets.id = ? AND (pets.created_by = ? OR ? = 'admin' OR EXISTS (SELECT 1 FROM pet_household_members m WHERE m.pet_id = pets.id AND m.user_id = ? AND m.revoked_at IS NULL))`,
        [id, user.id, user.role, user.id]
    );
}

petRouter.get('/', async (req: Request, res: Response) => {
    const user = res.locals.user as SessionUser;
    const where = ["(pets.created_by = ? OR ? = 'admin' OR EXISTS (SELECT 1 FROM pet_household_members m WHERE m.pet_id = pets.id AND m.user_id = ? AND m.revoked_at IS NULL))"];
    const params: (string | number)[] = [user.id, user.role, user.id];

    const search = parseSearchText(req.query.q);
    if (!search.ok) {
        res.status(400).json({ error: search.error });
        return;
    }

    const q = search.value;
    if (q) {
        const pattern = likePattern(q);
        where.push(`(pets.name LIKE ? ESCAPE '\\' OR pets.species LIKE ? ESCAPE '\\' OR COALESCE(pets.breed, '') LIKE ? ESCAPE '\\' OR people.name || ' ' || people.surname LIKE ? ESCAPE '\\')`);
        params.push(pattern, pattern, pattern, pattern);
    }
    const speciesFilter = parseSpeciesFilter(req.query.species);
    if (!speciesFilter.ok) {
        res.status(400).json({ error: speciesFilter.error });
        return;
    }
    if (speciesFilter.value) {
        where.push('pets.species = ? COLLATE NOCASE');
        params.push(speciesFilter.value);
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
    if (ownerId.value !== undefined) { where.push('pets.owner_id = ?'); params.push(ownerId.value); }
    if (minAge.value !== undefined) { where.push('pets.age >= ?'); params.push(minAge.value); }
    if (maxAge.value !== undefined) { where.push('pets.age <= ?'); params.push(maxAge.value); }

    const whereSql = `WHERE ${where.join(' AND ')}`;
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

petRouter.get('/species', async (_req: Request, res: Response) => {
    const user = res.locals.user as SessionUser;
    const rows = await db.all<{ species: string }[]>(
        `SELECT DISTINCT LOWER(TRIM(species)) AS species
         FROM pets WHERE TRIM(species) <> '' AND (created_by = ? OR ? = 'admin' OR EXISTS (SELECT 1 FROM pet_household_members m WHERE m.pet_id = pets.id AND m.user_id = ? AND m.revoked_at IS NULL))
         ORDER BY species COLLATE NOCASE`,
        [user.id, user.role, user.id]
    );
    res.json(rows.map((row) => row.species));
});

petRouter.get('/export.csv', async (_req: Request, res: Response) => {
    const user = res.locals.user as SessionUser;
    const rows = await db.all<{ id: number; name: string; species: string; breed: string | null; age: number | null; ownerId: number; ownerName: string }[]>(
        `SELECT pets.id, pets.name, pets.species, pets.breed, pets.age, pets.owner_id AS ownerId,
                people.name || ' ' || people.surname AS ownerName
         ${PET_FROM} WHERE pets.created_by = ? OR ? = 'admin' OR EXISTS (SELECT 1 FROM pet_household_members m WHERE m.pet_id = pets.id AND m.user_id = ? AND m.revoked_at IS NULL) ORDER BY pets.id`,
        [user.id, user.role, user.id]
    );
    const csv = toCsv([
        ["id", "name", "species", "breed", "age", "ownerId", "ownerName"],
        ...rows.map((row) => [row.id, row.name, row.species, row.breed, row.age, row.ownerId, row.ownerName])
    ]);
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.attachment("pets.csv").send(csv);
});

petRouter.get('/:id', async (req: Request, res: Response) => {
    const id = parseId(req.params.id);
    if (id === null) { res.status(400).json({ error: 'wrong id' }); return; }
    const pet = await findPet(id, res.locals.user as SessionUser);
    if (!pet) { res.status(404).json({ error: 'Pet not found' }); return; }
    res.json(pet);
});

petRouter.post('/', async (req: Request, res: Response) => {
    const parsed = parsePetInput(req.body);
    if (!parsed.ok) { res.status(400).json({ error: parsed.error }); return; }
    const user = res.locals.user as SessionUser;
    const { name, species, breed, age, ownerId } = parsed.value;
    const owner = await db.get<{ id: number }>(
        "SELECT id FROM people WHERE id = ? AND (created_by = ? OR ? = 'admin')",
        [ownerId, user.id, user.role]
    );
    if (!owner) { res.status(400).json({ error: 'wrong ownerId' }); return; }

    const created = await db.get<{ id: number }>(
        'INSERT INTO pets (name, species, breed, age, owner_id, created_by) VALUES (?, ?, ?, ?, ?, ?) RETURNING id',
        [name, species, breed, age, ownerId, user.id]
    );
    await writeAuditLog(user.id, "pet.create", "pet", created!.id, {}, req.ip ?? null);
    res.status(201).json(await findPet(created!.id, user));
});

petRouter.put('/:id', async (req: Request, res: Response) => {
    const id = parseId(req.params.id);
    if (id === null) { res.status(400).json({ error: 'wrong id' }); return; }
    const parsed = parsePetInput(req.body);
    if (!parsed.ok) { res.status(400).json({ error: parsed.error }); return; }
    const user = res.locals.user as SessionUser;
    const { name, species, breed, age, ownerId } = parsed.value;

    const access = await petAccess(id, user, true);
    if (!access) { res.status(404).json({ error: 'Pet not found or write access denied' }); return; }
    const current = await db.get<{ owner_id: number }>("SELECT owner_id FROM pets WHERE id = ?", id);
    if (!current) { res.status(404).json({ error: 'Pet not found' }); return; }
    if (access !== "owner" && current.owner_id !== ownerId) {
        res.status(403).json({ error: "Only the pet owner can change the linked person" }); return;
    }
    const owner = await db.get<{ id: number }>(
        "SELECT id FROM people WHERE id = ? AND (created_by = ? OR ? = 'admin')",
        [ownerId, user.id, user.role]
    );
    if (!owner && access === "owner") { res.status(400).json({ error: 'wrong ownerId' }); return; }

    const result = await db.run(
        `UPDATE pets SET name = ?, species = ?, breed = ?, age = ?, owner_id = ? WHERE id = ?`,
        [name, species, breed, age, ownerId, id]
    );
    if (result.changes === 0) { res.status(404).json({ error: 'Pet not found' }); return; }
    await writeAuditLog(user.id, "pet.update", "pet", id, {}, req.ip ?? null);
    res.json(await findPet(id, user));
});

petRouter.delete('/:id', async (req: Request, res: Response) => {
    const id = parseId(req.params.id);
    if (id === null) { res.status(400).json({ error: 'wrong id' }); return; }
    const user = res.locals.user as SessionUser;
    const access = await petAccess(id, user);
    if (access !== "owner") { res.status(access ? 403 : 404).json({ error: "Only the pet owner can delete this pet" }); return; }
    const documentRows = await db.all<{ storage_key: string }[]>("SELECT storage_key FROM pet_documents WHERE pet_id = ?", id);
    const result = await db.run("DELETE FROM pets WHERE id = ?", id);
    if (result.changes === 0) { res.status(404).json({ error: 'Pet not found' }); return; }
    await removeStoredPetDocuments(documentRows.map(row => row.storage_key)).catch(error => console.error("Pet document cleanup failed", error));
    await writeAuditLog(user.id, "pet.delete", "pet", id, {}, req.ip ?? null);
    res.status(200).json({ message: `Pet with id ${id} deleted successfully` });
});

/** Explicit ownership transfer is an administrator-only operation. */
petRouter.patch('/:id/ownership', requireAdmin, async (req: Request, res: Response) => {
    const id = parseId(req.params.id);
    const newOwnerId = req.body?.newOwnerId;
    if (id === null || !Number.isSafeInteger(newOwnerId) || newOwnerId <= 0) {
        res.status(400).json({ error: 'Invalid pet or newOwnerId' });
        return;
    }
    const target = await db.get<{ id: number }>("SELECT id FROM users WHERE id = ?", newOwnerId);
    if (!target) { res.status(400).json({ error: 'Target account not found' }); return; }
    const user = res.locals.user as SessionUser;
    let transactionOpen = false;
    try {
        await db.exec("BEGIN IMMEDIATE");
        transactionOpen = true;
        const result = await db.run("UPDATE pets SET created_by = ? WHERE id = ?", [newOwnerId, id]);
        if (result.changes === 0) {
            await db.exec("ROLLBACK");
            transactionOpen = false;
            res.status(404).json({ error: 'Pet not found' });
            return;
        }
        // Ownership transfer and share-link revocation commit as one unit.
        await db.run(
            "UPDATE share_links SET revoked_at = ? WHERE pet_id = ? AND revoked_at IS NULL",
            [new Date().toISOString(), id]
        );
        await db.run(
            "UPDATE pet_household_members SET revoked_at = ? WHERE pet_id = ? AND revoked_at IS NULL",
            [new Date().toISOString(), id]
        );
        await writeAuditLog(user.id, "pet.transfer", "pet", id, { newOwnerId }, req.ip ?? null);
        await db.exec("COMMIT");
        transactionOpen = false;
        res.status(204).end();
    } catch (error) {
        if (transactionOpen) await db.exec("ROLLBACK");
        if (error instanceof Error && /idx_pets_account_microchip|UNIQUE constraint failed: pets.created_by, pets.microchip_number/.test(error.message)) {
            res.status(409).json({ error: 'Target account already has a pet with this microchip number' });
            return;
        }
        throw error;
    }
});
