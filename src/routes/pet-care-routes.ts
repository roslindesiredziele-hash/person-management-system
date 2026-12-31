import { Router } from "express";
import type { Request, Response } from "express";
import { db } from "../db.ts";
import { requireAuth } from "../auth/middleware.ts";
import { parseId } from "../query.ts";
import { parseHealthRecordInput, parseWeightInput } from "../pet-care-validation.ts";
import { writeAuditLog } from "../security/audit.ts";

export const petCareRouter = Router();
petCareRouter.use(requireAuth);

type SessionUser = { id: number; role: "user" | "admin" };

async function visiblePet(petId: number, user: SessionUser): Promise<boolean> {
    const pet = await db.get<{ id: number }>(
        "SELECT id FROM pets WHERE id = ? AND (created_by = ? OR ? = 'admin')",
        [petId, user.id, user.role]
    );
    return Boolean(pet);
}

const RECORD_SELECT = `
    SELECT health_records.id AS id, health_records.pet_id AS petId,
           health_records.kind AS kind, health_records.title AS title,
           health_records.performed_on AS performedOn, health_records.next_due_on AS nextDueOn,
           health_records.repeat_every_days AS repeatEveryDays,
           health_records.provider_id AS providerId,
           CASE WHEN people.id IS NULL THEN NULL ELSE people.name || ' ' || people.surname END AS providerName,
           health_records.batch_or_dose AS batchOrDose, health_records.cost_cents AS costCents,
           health_records.notes AS notes, health_records.created_at AS createdAt,
           health_records.updated_at AS updatedAt
    FROM health_records LEFT JOIN people ON people.id = health_records.provider_id`;

petCareRouter.get("/:petId/records", async (req: Request, res: Response) => {
    const petId = parseId(req.params.petId);
    if (petId === null) { res.status(400).json({ error: "wrong pet id" }); return; }
    const user = res.locals.user as SessionUser;
    if (!await visiblePet(petId, user)) { res.status(404).json({ error: "Pet not found" }); return; }
    const rows = await db.all(`${RECORD_SELECT}
        WHERE health_records.pet_id = ? AND EXISTS (SELECT 1 FROM pets WHERE pets.id = health_records.pet_id AND (pets.created_by = ? OR ? = 'admin'))
        ORDER BY health_records.performed_on DESC, health_records.id DESC`,
        [petId, user.id, user.role]);
    res.json(rows);
});

petCareRouter.post("/:petId/records", async (req: Request, res: Response) => {
    const petId = parseId(req.params.petId);
    if (petId === null) { res.status(400).json({ error: "wrong pet id" }); return; }
    const user = res.locals.user as SessionUser;
    if (!await visiblePet(petId, user)) { res.status(404).json({ error: "Pet not found" }); return; }
    const parsed = parseHealthRecordInput(req.body);
    if (!parsed.ok) { res.status(400).json({ error: parsed.error }); return; }
    const value = parsed.value;
    if (value.providerId !== null) {
        const provider = await db.get<{ id: number }>(
            "SELECT people.id FROM people JOIN pets ON pets.id = ? WHERE people.id = ? AND people.created_by = pets.created_by",
            [petId, value.providerId]
        );
        if (!provider) { res.status(400).json({ error: "wrong providerId" }); return; }
    }
    const created = await db.get<{ id: number }>(`
        INSERT INTO health_records (
            pet_id, kind, title, performed_on, next_due_on, repeat_every_days,
            provider_id, batch_or_dose, cost_cents, notes, created_by
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
        [petId, value.kind, value.title, value.performedOn, value.nextDueOn,
         value.repeatEveryDays, value.providerId, value.batchOrDose, value.costCents,
         value.notes, user.id]);
    await writeAuditLog(user.id, "health_record.create", "health_record", created!.id, { petId, kind: value.kind }, req.ip ?? null);
    const row = await db.get(`${RECORD_SELECT} WHERE health_records.id = ?`, [created!.id]);
    res.status(201).json(row);
});

petCareRouter.put("/:petId/records/:recordId", async (req: Request, res: Response) => {
    const petId = parseId(req.params.petId);
    const recordId = parseId(req.params.recordId);
    if (petId === null || recordId === null) { res.status(400).json({ error: "wrong id" }); return; }
    const user = res.locals.user as SessionUser;
    if (!await visiblePet(petId, user)) { res.status(404).json({ error: "Pet not found" }); return; }
    const parsed = parseHealthRecordInput(req.body);
    if (!parsed.ok) { res.status(400).json({ error: parsed.error }); return; }
    const value = parsed.value;
    if (value.providerId !== null) {
        const provider = await db.get<{ id: number }>(
            "SELECT id FROM people WHERE id = ? AND (created_by = ? OR ? = 'admin')",
            [value.providerId, user.id, user.role]
        );
        if (!provider) { res.status(400).json({ error: "wrong providerId" }); return; }
    }
    const result = await db.run(`
        UPDATE health_records SET kind = ?, title = ?, performed_on = ?, next_due_on = ?,
            repeat_every_days = ?, provider_id = ?, batch_or_dose = ?, cost_cents = ?,
            notes = ?, updated_at = datetime('now')
        WHERE id = ? AND pet_id = ? AND EXISTS (SELECT 1 FROM pets WHERE pets.id = health_records.pet_id AND (pets.created_by = ? OR ? = 'admin'))`,
        [value.kind, value.title, value.performedOn, value.nextDueOn, value.repeatEveryDays,
         value.providerId, value.batchOrDose, value.costCents, value.notes,
         recordId, petId, user.id, user.role]);
    if (result.changes !== 1) { res.status(404).json({ error: "Health record not found" }); return; }
    await writeAuditLog(user.id, "health_record.update", "health_record", recordId, { petId, kind: value.kind }, req.ip ?? null);
    res.json(await db.get(`${RECORD_SELECT} WHERE health_records.id = ? AND health_records.pet_id = ?`, [recordId, petId]));
});

petCareRouter.delete("/:petId/records/:recordId", async (req: Request, res: Response) => {
    const petId = parseId(req.params.petId);
    const recordId = parseId(req.params.recordId);
    if (petId === null || recordId === null) { res.status(400).json({ error: "wrong id" }); return; }
    const user = res.locals.user as SessionUser;
    const result = await db.run(
        "DELETE FROM health_records WHERE id = ? AND pet_id = ? AND EXISTS (SELECT 1 FROM pets WHERE pets.id = health_records.pet_id AND (pets.created_by = ? OR ? = 'admin'))",
        [recordId, petId, user.id, user.role]);
    if (result.changes !== 1) { res.status(404).json({ error: "Health record not found" }); return; }
    await writeAuditLog(user.id, "health_record.delete", "health_record", recordId, { petId }, req.ip ?? null);
    res.status(204).end();
});

petCareRouter.get("/:petId/weights", async (req: Request, res: Response) => {
    const petId = parseId(req.params.petId);
    if (petId === null) { res.status(400).json({ error: "wrong pet id" }); return; }
    const user = res.locals.user as SessionUser;
    if (!await visiblePet(petId, user)) { res.status(404).json({ error: "Pet not found" }); return; }
    res.json(await db.all(
        "SELECT id, pet_id AS petId, measured_on AS measuredOn, weight_grams AS weightGrams FROM weights WHERE pet_id = ? AND EXISTS (SELECT 1 FROM pets WHERE pets.id = weights.pet_id AND (pets.created_by = ? OR ? = 'admin')) ORDER BY measured_on ASC",
        [petId, user.id, user.role]));
});

petCareRouter.post("/:petId/weights", async (req: Request, res: Response) => {
    const petId = parseId(req.params.petId);
    if (petId === null) { res.status(400).json({ error: "wrong pet id" }); return; }
    const user = res.locals.user as SessionUser;
    if (!await visiblePet(petId, user)) { res.status(404).json({ error: "Pet not found" }); return; }
    const parsed = parseWeightInput(req.body);
    if (!parsed.ok) { res.status(400).json({ error: parsed.error }); return; }
    const duplicate = await db.get<{ id: number }>(
        "SELECT id FROM weights WHERE pet_id = ? AND measured_on = ?",
        [petId, parsed.value.measuredOn]);
    if (duplicate) { res.status(409).json({ error: "A weight entry already exists for this date" }); return; }
    const created = await db.get<{ id: number }>(
        "INSERT INTO weights (pet_id, measured_on, weight_grams, created_by) VALUES (?, ?, ?, ?) RETURNING id",
        [petId, parsed.value.measuredOn, parsed.value.weightGrams, user.id]);
    await writeAuditLog(user.id, "pet.weight_recorded", "weight", created!.id, { petId }, req.ip ?? null);
    res.status(201).json({
        id: created!.id, petId, measuredOn: parsed.value.measuredOn,
        weightGrams: parsed.value.weightGrams
    });
});

petCareRouter.delete("/:petId/weights/:weightId", async (req: Request, res: Response) => {
    const petId = parseId(req.params.petId);
    const weightId = parseId(req.params.weightId);
    if (petId === null || weightId === null) { res.status(400).json({ error: "wrong id" }); return; }
    const user = res.locals.user as SessionUser;
    const result = await db.run(
        "DELETE FROM weights WHERE id = ? AND pet_id = ? AND EXISTS (SELECT 1 FROM pets WHERE pets.id = weights.pet_id AND (pets.created_by = ? OR ? = 'admin'))",
        [weightId, petId, user.id, user.role]);
    if (result.changes !== 1) { res.status(404).json({ error: "Weight entry not found" }); return; }
    await writeAuditLog(user.id, "pet.weight_deleted", "weight", weightId, { petId }, req.ip ?? null);
    res.status(204).end();
});
