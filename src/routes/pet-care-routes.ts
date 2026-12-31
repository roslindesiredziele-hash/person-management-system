import { Router } from "express";
import type { Request, Response } from "express";
import { db } from "../db.ts";
import { requireAuth } from "../auth/middleware.ts";
import { writeAuditLog } from "../security/audit.ts";
import { parseId } from "../query.ts";

export const petCareRouter = Router();
petCareRouter.use(requireAuth);

type SessionUser = { id: number; role: "user" | "admin" };
const RECORD_KINDS = ["vaccination", "deworming", "flea_tick", "medication", "vet_visit", "surgery", "test", "other"] as const;
type RecordKind = typeof RECORD_KINDS[number];

interface HealthRecordInput {
    kind: RecordKind;
    title: string;
    performedOn: string;
    nextDueOn: string | null;
    repeatEveryDays: number | null;
    providerId: number | null;
    batchOrDose: string | null;
    costCents: number | null;
    notes: string | null;
}

interface WeightInput {
    measuredOn: string;
    weightGrams: number;
}

function bodyOf(value: unknown): Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value)
        ? value as Record<string, unknown>
        : {};
}

function validDate(value: unknown): value is string {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const parsed = new Date(`${value}T00:00:00.000Z`);
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function hasWellFormedUnicode(value: string): boolean {
    for (let i = 0; i < value.length; i++) {
        const code = value.charCodeAt(i);
        if (code >= 0xD800 && code <= 0xDBFF) {
            const next = value.charCodeAt(i + 1);
            if (!(next >= 0xDC00 && next <= 0xDFFF)) return false;
            i++;
        } else if (code >= 0xDC00 && code <= 0xDFFF) {
            return false;
        }
    }
    return true;
}

function optionalText(value: unknown, max: number): string | null | undefined {
    if (value === undefined || value === null || value === "") return null;
    if (typeof value !== "string" || !hasWellFormedUnicode(value)) return undefined;
    const trimmed = value.trim();
    if (!trimmed || trimmed.length > max || /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/u.test(trimmed)) return undefined;
    return trimmed;
}

function parseHealthRecord(raw: unknown): { ok: true; value: HealthRecordInput } | { ok: false; error: string } {
    const body = bodyOf(raw);
    const kind = body.kind;
    const title = optionalText(body.title, 120);
    const batchOrDose = optionalText(body.batchOrDose, 100);
    const notes = optionalText(body.notes, 5000);
    const nextDueOn = body.nextDueOn === undefined || body.nextDueOn === null || body.nextDueOn === ""
        ? null : body.nextDueOn;
    const providerId = body.providerId === undefined || body.providerId === null || body.providerId === ""
        ? null : body.providerId;
    const repeatEveryDays = body.repeatEveryDays === undefined || body.repeatEveryDays === null || body.repeatEveryDays === ""
        ? null : body.repeatEveryDays;
    const costCents = body.costCents === undefined || body.costCents === null || body.costCents === ""
        ? null : body.costCents;

    if (typeof kind !== "string" || !RECORD_KINDS.includes(kind as RecordKind)) return { ok: false, error: "wrong kind" };
    if (title === undefined || title === null) return { ok: false, error: "wrong title" };
    if (!validDate(body.performedOn) || body.performedOn > new Date().toISOString().slice(0, 10)) {
        return { ok: false, error: "performedOn must be a valid date no later than today" };
    }
    if (nextDueOn !== null && (!validDate(nextDueOn) || nextDueOn < body.performedOn)) {
        return { ok: false, error: "nextDueOn must be a valid date on or after performedOn" };
    }
    if (repeatEveryDays !== null && (typeof repeatEveryDays !== "number" || !Number.isSafeInteger(repeatEveryDays) || repeatEveryDays < 1 || repeatEveryDays > 36500)) {
        return { ok: false, error: "wrong repeatEveryDays" };
    }
    if (providerId !== null && (typeof providerId !== "number" || !Number.isSafeInteger(providerId) || providerId <= 0)) {
        return { ok: false, error: "wrong providerId" };
    }
    if (costCents !== null && (typeof costCents !== "number" || !Number.isSafeInteger(costCents) || costCents < 0 || costCents > 1000000000)) {
        return { ok: false, error: "wrong costCents" };
    }
    if (batchOrDose === undefined || notes === undefined) return { ok: false, error: "wrong optional text field" };

    return {
        ok: true,
        value: {
            kind: kind as RecordKind,
            title,
            performedOn: body.performedOn,
            nextDueOn: nextDueOn as string | null,
            repeatEveryDays: repeatEveryDays as number | null,
            providerId: providerId as number | null,
            batchOrDose,
            costCents: costCents as number | null,
            notes,
        },
    };
}

function parseWeight(raw: unknown): { ok: true; value: WeightInput } | { ok: false; error: string } {
    const body = bodyOf(raw);
    if (!validDate(body.measuredOn) || body.measuredOn > new Date().toISOString().slice(0, 10)) {
        return { ok: false, error: "measuredOn must be a valid date no later than today" };
    }
    if (typeof body.weightGrams !== "number" || !Number.isSafeInteger(body.weightGrams) ||
        body.weightGrams < 1 || body.weightGrams > 1000000000) {
        return { ok: false, error: "weightGrams must be a positive integer" };
    }
    return { ok: true, value: { measuredOn: body.measuredOn, weightGrams: body.weightGrams } };
}

type PetProfileInput = {
    birthDate: string | null;
    birthDateEstimated: boolean;
    sex: "female" | "male" | "unknown";
    neutered: boolean | null;
    microchipNumber: string | null;
    colour: string | null;
    status: "active" | "deceased" | "rehomed";
    notes: string | null;
};

function parsePetProfile(raw: unknown): { ok: true; value: PetProfileInput } | { ok: false; error: string } {
    const body = bodyOf(raw);
    const birthDate = body.birthDate === undefined || body.birthDate === null || body.birthDate === "" ? null : body.birthDate;
    const microchipNumber = optionalText(body.microchipNumber, 50);
    const colour = optionalText(body.colour, 60);
    const notes = optionalText(body.notes, 5000);
    const sex = body.sex ?? "unknown";
    const status = body.status ?? "active";
    const neutered = body.neutered === undefined || body.neutered === null ? null : body.neutered;
    const estimated = body.birthDateEstimated ?? false;

    if (birthDate !== null && (!validDate(birthDate) || birthDate > new Date().toISOString().slice(0, 10))) {
        return { ok: false, error: "birthDate must be a valid date no later than today" };
    }
    if (typeof estimated !== "boolean" || (birthDate === null && estimated)) return { ok: false, error: "wrong birthDateEstimated" };
    if (sex !== "female" && sex !== "male" && sex !== "unknown") return { ok: false, error: "wrong sex" };
    if (neutered !== null && typeof neutered !== "boolean") return { ok: false, error: "wrong neutered" };
    if (microchipNumber === undefined || colour === undefined || notes === undefined) {
        return { ok: false, error: "wrong profile text field" };
    }
    if (status !== "active" && status !== "deceased" && status !== "rehomed") return { ok: false, error: "wrong status" };

    return {
        ok: true,
        value: {
            birthDate,
            birthDateEstimated: estimated,
            sex,
            neutered,
            microchipNumber,
            colour,
            status,
            notes,
        },
    };
}

async function visiblePet(petId: number, user: SessionUser, write = false): Promise<boolean> {
    if (user.role === "admin") return true;
    const pet = await db.get<{ created_by: number }>("SELECT created_by FROM pets WHERE id = ?", petId);
    if (!pet) return false;
    if (pet.created_by === user.id) return true;
    const member = await db.get<{ role: "editor" | "viewer" }>(
        "SELECT role FROM pet_household_members WHERE pet_id = ? AND user_id = ? AND revoked_at IS NULL",
        [petId, user.id]
    );
    return Boolean(member && (!write || member.role === "editor"));
}

async function visibleProvider(providerId: number, user: SessionUser): Promise<boolean> {
    const row = await db.get<{ id: number }>(
        "SELECT id FROM people WHERE id = ? AND (created_by = ? OR ? = 'admin')",
        [providerId, user.id, user.role]
    );
    return Boolean(row);
}

petCareRouter.get("/:petId/profile", async (req: Request, res: Response) => {
    const petId = parseId(req.params.petId);
    if (petId === null) { res.status(400).json({ error: "wrong pet id" }); return; }
    const user = res.locals.user as SessionUser;
    if (!await visiblePet(petId, user, false)) { res.status(404).json({ error: "Pet not found" }); return; }
    const profile = await db.get<{
        id: number;
        birthDate: string | null;
        birthDateEstimated: number;
        sex: string;
        neutered: number | null;
        microchipNumber: string | null;
        colour: string | null;
        status: string;
        notes: string | null;
    }>(
        `SELECT id, birth_date AS birthDate, birth_date_estimated AS birthDateEstimated,
                sex, neutered, microchip_number AS microchipNumber, colour, status, notes
         FROM pets WHERE id = ?`,
        petId
    );
    if (!profile) { res.status(404).json({ error: "Pet not found" }); return; }
    res.json({
        ...profile,
        birthDateEstimated: profile.birthDateEstimated === 1,
        neutered: profile.neutered === null ? null : profile.neutered === 1,
    });
});

petCareRouter.put("/:petId/profile", async (req: Request, res: Response) => {
    const petId = parseId(req.params.petId);
    if (petId === null) { res.status(400).json({ error: "wrong pet id" }); return; }
    const user = res.locals.user as SessionUser;
    if (!await visiblePet(petId, user, true)) { res.status(404).json({ error: "Pet not found" }); return; }
    const parsed = parsePetProfile(req.body);
    if (!parsed.ok) { res.status(400).json({ error: parsed.error }); return; }
    const v = parsed.value;
    try {
        const updated = await db.run(
            `UPDATE pets SET birth_date = ?, birth_date_estimated = ?, sex = ?, neutered = ?,
             microchip_number = ?, colour = ?, status = ?, notes = ?
             WHERE id = ? AND (created_by = ? OR ? = 'admin')`,
            [v.birthDate, v.birthDateEstimated ? 1 : 0, v.sex,
             v.neutered === null ? null : v.neutered ? 1 : 0, v.microchipNumber,
             v.colour, v.status, v.notes, petId, user.id, user.role]
        );
        if (updated.changes !== 1) { res.status(404).json({ error: "Pet not found" }); return; }
    } catch (error) {
        if (error instanceof Error && /idx_pets_account_microchip|UNIQUE constraint failed: pets.created_by, pets.microchip_number/.test(error.message)) {
            res.status(409).json({ error: "That microchip number is already registered to another pet in this account" });
            return;
        }
        throw error;
    }
    await writeAuditLog(user.id, "pet.profile.update", "pet", petId, { status: v.status }, req.ip ?? null);
    res.json({ id: petId, ...v });
});

petCareRouter.get("/:petId/records", async (req: Request, res: Response) => {
    const petId = parseId(req.params.petId);
    if (petId === null) { res.status(400).json({ error: "wrong pet id" }); return; }
    const user = res.locals.user as SessionUser;
    if (!await visiblePet(petId, user, false)) { res.status(404).json({ error: "Pet not found" }); return; }
    const records = await db.all(
        `SELECT id, pet_id AS petId, kind, title, performed_on AS performedOn,
                next_due_on AS nextDueOn, repeat_every_days AS repeatEveryDays,
                provider_id AS providerId, batch_or_dose AS batchOrDose,
                cost_cents AS costCents, notes, created_at AS createdAt,
                completed_at AS completedAt, next_record_id AS nextRecordId
         FROM health_records WHERE pet_id = ?
         ORDER BY performed_on DESC, id DESC`,
        [petId]
    );
    res.json(records);
});

petCareRouter.post("/:petId/records", async (req: Request, res: Response) => {
    const petId = parseId(req.params.petId);
    if (petId === null) { res.status(400).json({ error: "wrong pet id" }); return; }
    const user = res.locals.user as SessionUser;
    if (!await visiblePet(petId, user, true)) { res.status(404).json({ error: "Pet not found" }); return; }
    const parsed = parseHealthRecord(req.body);
    if (!parsed.ok) { res.status(400).json({ error: parsed.error }); return; }
    if (parsed.value.providerId !== null && !await visibleProvider(parsed.value.providerId, user)) {
        res.status(400).json({ error: "wrong providerId" });
        return;
    }
    const v = parsed.value;
    const inserted = await db.get<{ id: number }>(
        `INSERT INTO health_records
         (pet_id, kind, title, performed_on, next_due_on, repeat_every_days, provider_id,
          batch_or_dose, cost_cents, notes, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
        [petId, v.kind, v.title, v.performedOn, v.nextDueOn, v.repeatEveryDays,
         v.providerId, v.batchOrDose, v.costCents, v.notes, user.id]
    );
    await writeAuditLog(user.id, "pet.health_record.create", "health_record", inserted!.id, { petId, kind: v.kind }, req.ip ?? null);
    res.status(201).json({ id: inserted!.id, petId, ...v });
});

petCareRouter.put("/:petId/records/:recordId", async (req: Request, res: Response) => {
    const petId = parseId(req.params.petId);
    const recordId = parseId(req.params.recordId);
    if (petId === null || recordId === null) { res.status(400).json({ error: "wrong id" }); return; }
    const user = res.locals.user as SessionUser;
    if (!await visiblePet(petId, user, true)) { res.status(404).json({ error: "Pet not found" }); return; }
    const parsed = parseHealthRecord(req.body);
    if (!parsed.ok) { res.status(400).json({ error: parsed.error }); return; }
    if (parsed.value.providerId !== null && !await visibleProvider(parsed.value.providerId, user)) {
        res.status(400).json({ error: "wrong providerId" });
        return;
    }
    const v = parsed.value;
    const result = await db.run(
        `UPDATE health_records SET kind = ?, title = ?, performed_on = ?, next_due_on = ?,
         repeat_every_days = ?, provider_id = ?, batch_or_dose = ?, cost_cents = ?, notes = ?
         WHERE id = ? AND pet_id = ?`,
        [v.kind, v.title, v.performedOn, v.nextDueOn, v.repeatEveryDays, v.providerId,
         v.batchOrDose, v.costCents, v.notes, recordId, petId]
    );
    if (result.changes !== 1) { res.status(404).json({ error: "Health record not found" }); return; }
    await writeAuditLog(user.id, "pet.health_record.update", "health_record", recordId, { petId, kind: v.kind }, req.ip ?? null);
    res.json({ id: recordId, petId, ...v });
});

petCareRouter.delete("/:petId/records/:recordId", async (req: Request, res: Response) => {
    const petId = parseId(req.params.petId);
    const recordId = parseId(req.params.recordId);
    if (petId === null || recordId === null) { res.status(400).json({ error: "wrong id" }); return; }
    const user = res.locals.user as SessionUser;
    if (!await visiblePet(petId, user, true)) { res.status(404).json({ error: "Pet not found" }); return; }
    const result = await db.run(
        "DELETE FROM health_records WHERE id = ? AND pet_id = ?",
        [recordId, petId]
    );
    if (result.changes !== 1) { res.status(404).json({ error: "Health record not found" }); return; }
    await writeAuditLog(user.id, "pet.health_record.delete", "health_record", recordId, { petId }, req.ip ?? null);
    res.status(204).end();
});

petCareRouter.get("/:petId/weights", async (req: Request, res: Response) => {
    const petId = parseId(req.params.petId);
    if (petId === null) { res.status(400).json({ error: "wrong pet id" }); return; }
    const user = res.locals.user as SessionUser;
    if (!await visiblePet(petId, user, false)) { res.status(404).json({ error: "Pet not found" }); return; }
    const rows = await db.all(
        `SELECT id, pet_id AS petId, measured_on AS measuredOn, weight_grams AS weightGrams
         FROM weights WHERE pet_id = ?
         ORDER BY measured_on ASC, id ASC`,
        [petId]
    );
    res.json(rows);
});

petCareRouter.post("/:petId/weights", async (req: Request, res: Response) => {
    const petId = parseId(req.params.petId);
    if (petId === null) { res.status(400).json({ error: "wrong pet id" }); return; }
    const user = res.locals.user as SessionUser;
    if (!await visiblePet(petId, user, true)) { res.status(404).json({ error: "Pet not found" }); return; }
    const parsed = parseWeight(req.body);
    if (!parsed.ok) { res.status(400).json({ error: parsed.error }); return; }
    try {
        const inserted = await db.get<{ id: number }>(
            "INSERT INTO weights (pet_id, measured_on, weight_grams, created_by) VALUES (?, ?, ?, ?) RETURNING id",
            [petId, parsed.value.measuredOn, parsed.value.weightGrams, user.id]
        );
        await writeAuditLog(user.id, "pet.weight.create", "weight", inserted!.id, { petId }, req.ip ?? null);
        res.status(201).json({ id: inserted!.id, petId, ...parsed.value });
    } catch (error) {
        if (error instanceof Error && /UNIQUE constraint failed: weights\.pet_id, weights\.measured_on/.test(error.message)) {
            res.status(409).json({ error: "A weight entry already exists for this pet and date" });
            return;
        }
        throw error;
    }
});

petCareRouter.delete("/:petId/weights/:weightId", async (req: Request, res: Response) => {
    const petId = parseId(req.params.petId);
    const weightId = parseId(req.params.weightId);
    if (petId === null || weightId === null) { res.status(400).json({ error: "wrong id" }); return; }
    const user = res.locals.user as SessionUser;
    if (!await visiblePet(petId, user, true)) { res.status(404).json({ error: "Pet not found" }); return; }
    const result = await db.run(
        "DELETE FROM weights WHERE id = ? AND pet_id = ?",
        [weightId, petId]
    );
    if (result.changes !== 1) { res.status(404).json({ error: "Weight entry not found" }); return; }
    await writeAuditLog(user.id, "pet.weight.delete", "weight", weightId, { petId }, req.ip ?? null);
    res.status(204).end();
});
