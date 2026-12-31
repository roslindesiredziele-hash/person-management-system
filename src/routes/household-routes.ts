import { Router } from "express";
import type { Request, Response } from "express";
import { db } from "../db.ts";
import { requireAuth } from "../auth/middleware.ts";
import { parseId } from "../query.ts";
import { writeAuditLog } from "../security/audit.ts";

export const householdRouter = Router();
householdRouter.use(requireAuth);
type User = { id: number; role: "user" | "admin" };

async function petAccess(petId: number, user: User, write = false): Promise<"owner" | "editor" | "viewer" | null> {
    if (user.role === "admin") return "owner";
    const pet = await db.get<{ created_by: number }>("SELECT created_by FROM pets WHERE id = ?", petId);
    if (!pet) return null;
    if (pet.created_by === user.id) return "owner";
    const member = await db.get<{ role: "editor" | "viewer" }>(
        "SELECT role FROM pet_household_members WHERE pet_id = ? AND user_id = ? AND revoked_at IS NULL",
        [petId, user.id]
    );
    if (!member || (write && member.role !== "editor")) return null;
    return member.role;
}
function text(value: unknown, max: number): string | null {
    if (typeof value !== "string") return null;
    const result = value.trim();
    return result.length > 0 && result.length <= max && !/[\\u0000-\\u001f\\u007f-\\u009f]/u.test(result) ? result : null;
}
function date(value: unknown): value is string {
    if (typeof value !== "string" || !/^\\d{4}-\\d{2}-\\d{2}$/.test(value)) return false;
    const d = new Date(value + "T00:00:00.000Z");
    return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

householdRouter.get("/:petId/household", async (req: Request, res: Response) => {
    const petId = parseId(req.params.petId), user = res.locals.user as User;
    if (petId === null) { res.status(400).json({ error: "Invalid pet id" }); return; }
    const access = await petAccess(petId, user);
    if (!access) { res.status(404).json({ error: "Pet not found" }); return; }
    const owner = await db.get<{ userId: number; username: string }>(
        "SELECT users.id AS userId, users.username FROM pets JOIN users ON users.id = pets.created_by WHERE pets.id = ?", petId
    );
    const members = await db.all(
        `SELECT m.id, m.user_id AS userId, u.username, m.role, m.created_at AS createdAt
         FROM pet_household_members m JOIN users u ON u.id = m.user_id
         WHERE m.pet_id = ? AND m.revoked_at IS NULL ORDER BY m.id`, petId
    );
    res.json({ owner, members, currentRole: access });
});

householdRouter.post("/:petId/household", async (req: Request, res: Response) => {
    const petId = parseId(req.params.petId), user = res.locals.user as User;
    const username = text(req.body?.username, 80), role = req.body?.role;
    if (petId === null || !username || (role !== "editor" && role !== "viewer")) {
        res.status(400).json({ error: "A valid username and editor/viewer role are required" }); return;
    }
    const access = await petAccess(petId, user);
    if (access !== "owner") { res.status(access ? 403 : 404).json({ error: "Only the pet owner can manage household access" }); return; }
    const target = await db.get<{ id: number }>("SELECT id FROM users WHERE username = ? COLLATE NOCASE", username);
    if (!target) { res.status(404).json({ error: "Account not found" }); return; }
    if (target.id === user.id) { res.status(409).json({ error: "The owner already has full access" }); return; }
    const existing = await db.get<{ id: number }>("SELECT id FROM pet_household_members WHERE pet_id = ? AND user_id = ?", [petId, target.id]);
    if (existing) {
        await db.run("UPDATE pet_household_members SET role = ?, invited_by = ?, revoked_at = NULL WHERE id = ?", [role, user.id, existing.id]);
    } else {
        await db.run("INSERT INTO pet_household_members (pet_id, user_id, role, invited_by) VALUES (?, ?, ?, ?)", [petId, target.id, role, user.id]);
    }
    await writeAuditLog(user.id, "pet.household.grant", "pet", petId, { memberUserId: target.id, role }, req.ip ?? null);
    res.status(201).json({ userId: target.id, username: target.id, role });
});

householdRouter.delete("/:petId/household/:memberId", async (req: Request, res: Response) => {
    const petId = parseId(req.params.petId), memberId = parseId(req.params.memberId), user = res.locals.user as User;
    if (petId === null || memberId === null) { res.status(400).json({ error: "Invalid id" }); return; }
    const access = await petAccess(petId, user);
    if (access !== "owner") { res.status(access ? 403 : 404).json({ error: "Only the pet owner can revoke access" }); return; }
    const result = await db.run(
        "UPDATE pet_household_members SET revoked_at = ? WHERE pet_id = ? AND user_id = ? AND revoked_at IS NULL",
        [new Date().toISOString(), petId, memberId]
    );
    if (!result.changes) { res.status(404).json({ error: "Active household member not found" }); return; }
    await writeAuditLog(user.id, "pet.household.revoke", "pet", petId, { memberUserId: memberId }, req.ip ?? null);
    res.status(204).end();
});

householdRouter.get("/:petId/medication-courses", async (req: Request, res: Response) => {
    const petId = parseId(req.params.petId), user = res.locals.user as User;
    if (petId === null) { res.status(400).json({ error: "Invalid pet id" }); return; }
    if (!await petAccess(petId, user)) { res.status(404).json({ error: "Pet not found" }); return; }
    const rows = await db.all(
        `SELECT id, pet_id AS petId, medication_name AS medicationName, instructions,
                start_on AS startOn, end_on AS endOn, created_at AS createdAt
         FROM medication_courses WHERE pet_id = ? ORDER BY start_on DESC, id DESC`, petId
    );
    res.json(rows);
});

householdRouter.post("/:petId/medication-courses", async (req: Request, res: Response) => {
    const petId = parseId(req.params.petId), user = res.locals.user as User;
    const medicationName = text(req.body?.medicationName, 120), instructions = req.body?.instructions == null || req.body.instructions === "" ? null : text(req.body.instructions, 2000);
    const startOn = req.body?.startOn, endOn = req.body?.endOn == null || req.body.endOn === "" ? null : req.body.endOn;
    if (petId === null || !medicationName || instructions === undefined || !date(startOn) || (endOn !== null && (!date(endOn) || endOn < startOn))) {
        res.status(400).json({ error: "Invalid medication course fields" }); return;
    }
    const access = await petAccess(petId, user, true);
    if (!access) { res.status(404).json({ error: "Pet not found or write access denied" }); return; }
    const row = await db.get<{ id: number }>(
        "INSERT INTO medication_courses (pet_id, medication_name, instructions, start_on, end_on, created_by) VALUES (?, ?, ?, ?, ?, ?) RETURNING id",
        [petId, medicationName, instructions, startOn, endOn, user.id]
    );
    await writeAuditLog(user.id, "medication.course.create", "medication_course", row!.id, { petId }, req.ip ?? null);
    res.status(201).json({ id: row!.id, petId, medicationName, instructions, startOn, endOn });
});

householdRouter.post("/:petId/medication-courses/:courseId/doses", async (req: Request, res: Response) => {
    const petId = parseId(req.params.petId), courseId = parseId(req.params.courseId), user = res.locals.user as User;
    const scheduledAt = text(req.body?.scheduledAt, 40), amount = text(req.body?.amount, 80);
    const administeredAt = req.body?.administeredAt == null || req.body.administeredAt === "" ? null : text(req.body.administeredAt, 40);
    const notes = req.body?.notes == null || req.body.notes === "" ? null : text(req.body.notes, 1000);
    if (petId === null || courseId === null || !scheduledAt || !Number.isFinite(Date.parse(scheduledAt)) || !amount || (administeredAt !== null && (!administeredAt || !Number.isFinite(Date.parse(administeredAt)))) || (notes === null && req.body?.notes != null && req.body.notes !== "")) {
        res.status(400).json({ error: "Invalid dose fields" }); return;
    }
    const access = await petAccess(petId, user, true);
    if (!access) { res.status(404).json({ error: "Pet not found or write access denied" }); return; }
    const course = await db.get<{ id: number }>("SELECT id FROM medication_courses WHERE id = ? AND pet_id = ?", [courseId, petId]);
    if (!course) { res.status(404).json({ error: "Medication course not found" }); return; }
    try {
        const row = await db.get<{ id: number }>(
            "INSERT INTO medication_doses (course_id, scheduled_at, amount, administered_at, notes, created_by) VALUES (?, ?, ?, ?, ?, ?) RETURNING id",
            [courseId, scheduledAt, amount, administeredAt, notes, user.id]
        );
        await writeAuditLog(user.id, "medication.dose.create", "medication_dose", row!.id, { petId, courseId }, req.ip ?? null);
        res.status(201).json({ id: row!.id, courseId, scheduledAt, amount, administeredAt, notes });
    } catch (error) {
        if (error instanceof Error && error.message.includes("UNIQUE constraint failed: medication_doses.course_id, medication_doses.scheduled_at")) {
            res.status(409).json({ error: "A dose is already scheduled for this time" }); return;
        }
        throw error;
    }
});

householdRouter.get("/:petId/medication-courses/:courseId/doses", async (req: Request, res: Response) => {
    const petId = parseId(req.params.petId), courseId = parseId(req.params.courseId), user = res.locals.user as User;
    if (petId === null || courseId === null) { res.status(400).json({ error: "Invalid id" }); return; }
    if (!await petAccess(petId, user)) { res.status(404).json({ error: "Pet not found" }); return; }
    const course = await db.get<{ id: number }>("SELECT id FROM medication_courses WHERE id = ? AND pet_id = ?", [courseId, petId]);
    if (!course) { res.status(404).json({ error: "Medication course not found" }); return; }
    res.json(await db.all(
        `SELECT id, course_id AS courseId, scheduled_at AS scheduledAt, amount,
                administered_at AS administeredAt, notes, created_at AS createdAt
         FROM medication_doses WHERE course_id = ? ORDER BY scheduled_at, id`, courseId
    ));
});
