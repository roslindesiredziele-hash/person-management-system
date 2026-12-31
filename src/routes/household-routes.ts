import { Router } from "express";
import express from "express";
import type { Request, Response } from "express";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { db } from "../db.ts";
import { requireAuth } from "../auth/middleware.ts";
import { rateLimit } from "../auth/rate-limit.ts";
import { parseId } from "../query.ts";
import { writeAuditLog } from "../security/audit.ts";

export const householdRouter = Router();
householdRouter.use(requireAuth);
type User = { id: number; role: "user" | "admin" };
type Access = "owner" | "editor" | "viewer" | null;
const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;
const DOCUMENT_ROOT = path.resolve(process.env.PRIVATE_DOCUMENTS_DIR ?? "./data/private-documents");

export async function removeStoredPetDocuments(storageKeys: string[]): Promise<void> {
    for (const key of storageKeys) {
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(key)) continue;
        await unlink(path.join(DOCUMENT_ROOT, key)).catch(error => {
            if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
        });
    }
}

async function petAccess(petId: number, user: User, write = false): Promise<Access> {
    const pet = await db.get<{ created_by: number }>("SELECT created_by FROM pets WHERE id = ?", petId);
    if (!pet) return null;
    if (user.role === "admin" || pet.created_by === user.id) return "owner";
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
    return result.length > 0 && result.length <= max && !/[\u0000-\u001f\u007f-\u009f]/u.test(result) ? result : null;
}
function multilineText(value: unknown, max: number): string | null {
    if (typeof value !== "string") return null;
    const result = value.trim();
    return result.length > 0 && result.length <= max && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/u.test(result) ? result : null;
}
function date(value: unknown): value is string {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const d = new Date(value + "T00:00:00.000Z");
    return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === value;
}
function isoDateTime(value: unknown): string | null {
    if (typeof value !== "string" || value.length > 40 || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) return null;
    const timestamp = Date.parse(value);
    return Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null;
}
function safeOriginalName(value: string): string {
    const basename = path.basename(value.replace(/\\/g, "/")).replace(/[\u0000-\u001f\u007f-\u009f]/g, "").trim();
    return (basename || "document").slice(0, 180);
}
function multipartFile(body: Buffer, contentType: string): { filename: string; declaredType: string; bytes: Buffer } | null {
    const match = /^multipart\/form-data\s*;\s*boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(contentType);
    const boundary = match?.[1] ?? match?.[2];
    if (!boundary || boundary.length > 70 || !/^[0-9A-Za-z'()+_,./:=?-]+$/.test(boundary)) return null;
    const marker = Buffer.from("--" + boundary);
    const headerEnd = Buffer.from("\r\n\r\n");
    const first = body.indexOf(marker);
    if (first !== 0) return null;
    const headersAt = body.indexOf(headerEnd, marker.length);
    if (headersAt < 0) return null;
    const headers = body.subarray(marker.length + 2, headersAt).toString("latin1");
    const disposition = /^content-disposition:\s*form-data;\s*name="file";\s*filename="([^"]*)"$/im.exec(headers);
    const type = /^content-type:\s*([^\r\n]+)$/im.exec(headers);
    if (!disposition || !type) return null;
    const dataStart = headersAt + headerEnd.length;
    const next = body.indexOf(Buffer.from("\r\n" + "--" + boundary), dataStart);
    if (next < 0) return null;
    const trailing = body.subarray(next + 2 + marker.length).toString("latin1");
    if (!/^--\r\n?$/.test(trailing) && trailing !== "--") return null;
    return { filename: safeOriginalName(disposition[1]), declaredType: type[1].trim().toLowerCase(), bytes: body.subarray(dataStart, next) };
}
function crc32(bytes: Buffer): number {
    let crc = 0xffffffff;
    for (const byte of bytes) {
        crc ^= byte;
        for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
    }
    return (crc ^ 0xffffffff) >>> 0;
}
function validPng(bytes: Buffer): boolean {
    const signature = Buffer.from([137,80,78,71,13,10,26,10]);
    if (bytes.length < 45 || !bytes.subarray(0, 8).equals(signature)) return false;
    let offset = 8, sawHeader = false, sawData = false, sawEnd = false;
    while (offset + 12 <= bytes.length) {
        const length = bytes.readUInt32BE(offset);
        if (length > bytes.length - offset - 12) return false;
        const type = bytes.toString("ascii", offset + 4, offset + 8);
        const expectedCrc = bytes.readUInt32BE(offset + 8 + length);
        if (crc32(bytes.subarray(offset + 4, offset + 8 + length)) !== expectedCrc) return false;
        if (!sawHeader && (type !== "IHDR" || length !== 13)) return false;
        if (type === "IHDR") {
            if (sawHeader || bytes.readUInt32BE(offset + 8) === 0 || bytes.readUInt32BE(offset + 12) === 0) return false;
            sawHeader = true;
        }
        if (type === "IDAT" && length > 0) sawData = true;
        if (type === "IEND") {
            if (length !== 0 || !sawData) return false;
            sawEnd = true; offset += 12; break;
        }
        offset += length + 12;
    }
    return sawHeader && sawData && sawEnd && offset === bytes.length;
}
function validJpeg(bytes: Buffer): boolean {
    if (bytes.length < 16 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[bytes.length - 2] !== 0xff || bytes[bytes.length - 1] !== 0xd9) return false;
    let offset = 2, sawFrame = false;
    while (offset < bytes.length - 2) {
        if (bytes[offset] !== 0xff) return false;
        while (bytes[offset] === 0xff) offset++;
        const marker = bytes[offset++];
        if (marker === 0xda) {
            if (!sawFrame || offset + 2 > bytes.length - 2) return false;
            const length = bytes.readUInt16BE(offset);
            return length >= 6 && offset + length <= bytes.length - 2;
        }
        if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) continue;
        if (offset + 2 > bytes.length - 2) return false;
        const length = bytes.readUInt16BE(offset);
        if (length < 2 || offset + length > bytes.length - 2) return false;
        if ([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(marker)) {
            if (length < 8 || bytes.readUInt16BE(offset + 3) === 0 || bytes.readUInt16BE(offset + 5) === 0) return false;
            sawFrame = true;
        }
        offset += length;
    }
    return false;
}
function validPdf(bytes: Buffer): boolean {
    if (bytes.length < 32 || bytes.subarray(0, 5).toString("ascii") !== "%PDF-") return false;
    const tail = bytes.subarray(Math.max(0, bytes.length - 2048)).toString("latin1");
    return tail.includes("startxref") && tail.includes("%%EOF");
}
function detectType(bytes: Buffer): "application/pdf" | "image/jpeg" | "image/png" | null {
    if (validPdf(bytes)) return "application/pdf";
    if (validPng(bytes)) return "image/png";
    if (validJpeg(bytes)) return "image/jpeg";
    return null;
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
    const target = await db.get<{ id: number; username: string }>("SELECT id, username FROM users WHERE username = ? COLLATE NOCASE", username);
    if (!target) { res.status(404).json({ error: "Account not found" }); return; }
    if (target.id === user.id) { res.status(409).json({ error: "The owner already has full access" }); return; }
    const existing = await db.get<{ id: number }>("SELECT id FROM pet_household_members WHERE pet_id = ? AND user_id = ?", [petId, target.id]);
    if (existing) {
        await db.run("UPDATE pet_household_members SET role = ?, invited_by = ?, revoked_at = NULL WHERE id = ?", [role, user.id, existing.id]);
    } else {
        await db.run("INSERT INTO pet_household_members (pet_id, user_id, role, invited_by) VALUES (?, ?, ?, ?)", [petId, target.id, role, user.id]);
    }
    await writeAuditLog(user.id, "pet.household.grant", "pet", petId, { memberUserId: target.id, role }, req.ip ?? null);
    res.status(201).json({ userId: target.id, username: target.username, role });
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
    res.json(await db.all(
        `SELECT id, pet_id AS petId, medication_name AS medicationName, instructions,
                start_on AS startOn, end_on AS endOn, created_at AS createdAt
         FROM medication_courses WHERE pet_id = ? ORDER BY start_on DESC, id DESC`, petId
    ));
});
householdRouter.post("/:petId/medication-courses", async (req: Request, res: Response) => {
    const petId = parseId(req.params.petId), user = res.locals.user as User;
    const medicationName = text(req.body?.medicationName, 120);
    const instructions = req.body?.instructions == null || req.body.instructions === "" ? null : multilineText(req.body.instructions, 2000);
    const startOn = req.body?.startOn, endOn = req.body?.endOn == null || req.body.endOn === "" ? null : req.body.endOn;
    if (petId === null || !medicationName || (req.body?.instructions != null && req.body.instructions !== "" && !instructions) ||
        !date(startOn) || (endOn !== null && (!date(endOn) || endOn < startOn))) {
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
householdRouter.put("/:petId/medication-courses/:courseId", async (req: Request, res: Response) => {
    const petId = parseId(req.params.petId), courseId = parseId(req.params.courseId), user = res.locals.user as User;
    const medicationName = text(req.body?.medicationName, 120);
    const instructions = req.body?.instructions == null || req.body.instructions === "" ? null : text(req.body.instructions, 2000);
    const startOn = req.body?.startOn, endOn = req.body?.endOn == null || req.body.endOn === "" ? null : req.body.endOn;
    if (petId === null || courseId === null || !medicationName ||
        (req.body?.instructions != null && req.body.instructions !== "" && !instructions) ||
        !date(startOn) || (endOn !== null && (!date(endOn) || endOn < startOn))) {
        res.status(400).json({ error: "Invalid medication course fields" }); return;
    }
    if (!await petAccess(petId, user, true)) { res.status(404).json({ error: "Pet not found or write access denied" }); return; }
    const result = await db.run(
        "UPDATE medication_courses SET medication_name = ?, instructions = ?, start_on = ?, end_on = ? WHERE id = ? AND pet_id = ?",
        [medicationName, instructions, startOn, endOn, courseId, petId]
    );
    if (!result.changes) { res.status(404).json({ error: "Medication course not found" }); return; }
    await writeAuditLog(user.id, "medication.course.update", "medication_course", courseId, { petId }, req.ip ?? null);
    res.json({ id: courseId, petId, medicationName, instructions, startOn, endOn });
});
householdRouter.delete("/:petId/medication-courses/:courseId", async (req: Request, res: Response) => {
    const petId = parseId(req.params.petId), courseId = parseId(req.params.courseId), user = res.locals.user as User;
    if (petId === null || courseId === null) { res.status(400).json({ error: "Invalid id" }); return; }
    if (!await petAccess(petId, user, true)) { res.status(404).json({ error: "Pet not found or write access denied" }); return; }
    const result = await db.run("DELETE FROM medication_courses WHERE id = ? AND pet_id = ?", [courseId, petId]);
    if (!result.changes) { res.status(404).json({ error: "Medication course not found" }); return; }
    await writeAuditLog(user.id, "medication.course.delete", "medication_course", courseId, { petId }, req.ip ?? null);
    res.status(204).end();
});
householdRouter.post("/:petId/medication-courses/:courseId/doses", async (req: Request, res: Response) => {
    const petId = parseId(req.params.petId), courseId = parseId(req.params.courseId), user = res.locals.user as User;
    const scheduledAt = isoDateTime(req.body?.scheduledAt), amount = text(req.body?.amount, 80);
    const administeredAt = req.body?.administeredAt == null || req.body.administeredAt === "" ? null : isoDateTime(req.body.administeredAt);
    const notes = req.body?.notes == null || req.body.notes === "" ? null : multilineText(req.body.notes, 1000);
    if (petId === null || courseId === null || !scheduledAt || !amount ||
        (req.body?.administeredAt != null && req.body.administeredAt !== "" && !administeredAt) ||
        (req.body?.notes != null && req.body.notes !== "" && !notes)) {
        res.status(400).json({ error: "Invalid dose fields" }); return;
    }
    if (!await petAccess(petId, user, true)) { res.status(404).json({ error: "Pet not found or write access denied" }); return; }
    if (!await db.get("SELECT id FROM medication_courses WHERE id = ? AND pet_id = ?", [courseId, petId])) {
        res.status(404).json({ error: "Medication course not found" }); return;
    }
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
householdRouter.put("/:petId/medication-courses/:courseId/doses/:doseId", async (req: Request, res: Response) => {
    const petId = parseId(req.params.petId), courseId = parseId(req.params.courseId), doseId = parseId(req.params.doseId), user = res.locals.user as User;
    const scheduledAt = isoDateTime(req.body?.scheduledAt), amount = text(req.body?.amount, 80);
    const administeredAt = req.body?.administeredAt == null || req.body.administeredAt === "" ? null : isoDateTime(req.body.administeredAt);
    const notes = req.body?.notes == null || req.body.notes === "" ? null : multilineText(req.body.notes, 1000);
    if (petId === null || courseId === null || doseId === null || !scheduledAt || !amount ||
        (req.body?.administeredAt != null && req.body.administeredAt !== "" && !administeredAt) ||
        (req.body?.notes != null && req.body.notes !== "" && !notes)) {
        res.status(400).json({ error: "Invalid dose fields" }); return;
    }
    if (!await petAccess(petId, user, true)) { res.status(404).json({ error: "Pet not found or write access denied" }); return; }
    if (!await db.get("SELECT id FROM medication_courses WHERE id = ? AND pet_id = ?", [courseId, petId])) {
        res.status(404).json({ error: "Medication course not found" }); return;
    }
    let result: { changes: number };
    try {
        result = await db.run(
            "UPDATE medication_doses SET scheduled_at = ?, amount = ?, administered_at = ?, notes = ? WHERE id = ? AND course_id = ?",
            [scheduledAt, amount, administeredAt, notes, doseId, courseId]
        );
    } catch (error) {
        if (error instanceof Error && error.message.includes("UNIQUE constraint failed: medication_doses.course_id, medication_doses.scheduled_at")) {
            res.status(409).json({ error: "A dose is already scheduled for this time" }); return;
        }
        throw error;
    }
    if (!result.changes) { res.status(404).json({ error: "Dose not found" }); return; }
    await writeAuditLog(user.id, "medication.dose.update", "medication_dose", doseId, { petId, courseId }, req.ip ?? null);
    res.json({ id: doseId, courseId, scheduledAt, amount, administeredAt, notes });
});
householdRouter.delete("/:petId/medication-courses/:courseId/doses/:doseId", async (req: Request, res: Response) => {
    const petId = parseId(req.params.petId), courseId = parseId(req.params.courseId), doseId = parseId(req.params.doseId), user = res.locals.user as User;
    if (petId === null || courseId === null || doseId === null) { res.status(400).json({ error: "Invalid id" }); return; }
    if (!await petAccess(petId, user, true)) { res.status(404).json({ error: "Pet not found or write access denied" }); return; }
    if (!await db.get("SELECT id FROM medication_courses WHERE id = ? AND pet_id = ?", [courseId, petId])) {
        res.status(404).json({ error: "Medication course not found" }); return;
    }
    const result = await db.run("DELETE FROM medication_doses WHERE id = ? AND course_id = ?", [doseId, courseId]);
    if (!result.changes) { res.status(404).json({ error: "Dose not found" }); return; }
    await writeAuditLog(user.id, "medication.dose.delete", "medication_dose", doseId, { petId, courseId }, req.ip ?? null);
    res.status(204).end();
});
householdRouter.get("/:petId/medication-courses/:courseId/doses", async (req: Request, res: Response) => {
    const petId = parseId(req.params.petId), courseId = parseId(req.params.courseId), user = res.locals.user as User;
    if (petId === null || courseId === null) { res.status(400).json({ error: "Invalid id" }); return; }
    if (!await petAccess(petId, user)) { res.status(404).json({ error: "Pet not found" }); return; }
    if (!await db.get("SELECT id FROM medication_courses WHERE id = ? AND pet_id = ?", [courseId, petId])) {
        res.status(404).json({ error: "Medication course not found" }); return;
    }
    res.json(await db.all(
        `SELECT id, course_id AS courseId, scheduled_at AS scheduledAt, amount,
                administered_at AS administeredAt, notes, created_at AS createdAt
         FROM medication_doses WHERE course_id = ? ORDER BY scheduled_at, id`, courseId
    ));
});

/* Multipart is parsed as a bounded raw body so the request cannot write outside
   the private storage directory. Only one file part is accepted. */
householdRouter.post("/:petId/documents", rateLimit(10, 60 * 60 * 1000, "pet-document-upload"), express.raw({ type: "multipart/form-data", limit: "11mb" }), async (req: Request, res: Response) => {
    const petId = parseId(req.params.petId), user = res.locals.user as User;
    if (petId === null) { res.status(400).json({ error: "Invalid pet id" }); return; }
    if (!await petAccess(petId, user, true)) { res.status(404).json({ error: "Pet not found or write access denied" }); return; }
    if (!Buffer.isBuffer(req.body)) { res.status(400).json({ error: "A multipart file upload is required" }); return; }
    const parsed = multipartFile(req.body, req.headers["content-type"] ?? "");
    if (!parsed || parsed.bytes.length < 1 || parsed.bytes.length > MAX_DOCUMENT_BYTES) {
        res.status(400).json({ error: "Upload one file no larger than 10 MiB" }); return;
    }
    const mediaType = detectType(parsed.bytes);
    if (!mediaType || parsed.declaredType !== mediaType) {
        res.status(415).json({ error: "Only correctly typed PDF, PNG and JPEG files are accepted" }); return;
    }
    const storageKey = randomUUID();
    await mkdir(DOCUMENT_ROOT, { recursive: true, mode: 0o700 });
    const target = path.join(DOCUMENT_ROOT, storageKey);
    await writeFile(target, parsed.bytes, { flag: "wx", mode: 0o600 });
    try {
        await db.exec("BEGIN IMMEDIATE");
        const row = await db.get<{ id: number }>(
            "INSERT INTO pet_documents (pet_id, storage_key, original_name, media_type, size_bytes, uploaded_by) VALUES (?, ?, ?, ?, ?, ?) RETURNING id",
            [petId, storageKey, parsed.filename, mediaType, parsed.bytes.length, user.id]
        );
        await writeAuditLog(user.id, "pet.document.upload", "pet_document", row!.id, { petId, mediaType, sizeBytes: parsed.bytes.length }, req.ip ?? null);
        await db.exec("COMMIT");
        res.status(201).json({ id: row!.id, petId, filename: parsed.filename, mediaType, sizeBytes: parsed.bytes.length, createdAt: new Date().toISOString() });
    } catch (error) {
        await db.exec("ROLLBACK").catch(() => undefined);
        await unlink(target).catch(() => undefined);
        throw error;
    }
});
householdRouter.get("/:petId/documents", async (req: Request, res: Response) => {
    const petId = parseId(req.params.petId), user = res.locals.user as User;
    if (petId === null) { res.status(400).json({ error: "Invalid pet id" }); return; }
    if (!await petAccess(petId, user)) { res.status(404).json({ error: "Pet not found" }); return; }
    res.json(await db.all(
        `SELECT id, pet_id AS petId, original_name AS filename, media_type AS mediaType,
                size_bytes AS sizeBytes, created_at AS createdAt
         FROM pet_documents WHERE pet_id = ? ORDER BY created_at DESC, id DESC`, petId
    ));
});
householdRouter.get("/:petId/documents/:documentId/download", async (req: Request, res: Response) => {
    const petId = parseId(req.params.petId), documentId = parseId(req.params.documentId), user = res.locals.user as User;
    if (petId === null || documentId === null) { res.status(400).json({ error: "Invalid id" }); return; }
    if (!await petAccess(petId, user)) { res.status(404).json({ error: "Document not found" }); return; }
    const doc = await db.get<{ storage_key: string; original_name: string; media_type: string }>(
        "SELECT storage_key, original_name, media_type FROM pet_documents WHERE id = ? AND pet_id = ?", [documentId, petId]
    );
    if (!doc) { res.status(404).json({ error: "Document not found" }); return; }
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(doc.storage_key)) { res.status(404).json({ error: "Document not found" }); return; }
    const target = path.join(DOCUMENT_ROOT, doc.storage_key);
    let bytes: Buffer;
    try {
        bytes = await readFile(target);
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") {
            res.status(404).json({ error: "Document file is unavailable" }); return;
        }
        throw error;
    }
    res.set({
        "Content-Type": doc.media_type,
        "Content-Length": String(bytes.length),
        "Content-Disposition": `attachment; filename="document-${documentId}"`,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store",
        "Content-Security-Policy": "default-src 'none'; sandbox"
    });
    res.send(bytes);
});
householdRouter.delete("/:petId/documents/:documentId", async (req: Request, res: Response) => {
    const petId = parseId(req.params.petId), documentId = parseId(req.params.documentId), user = res.locals.user as User;
    if (petId === null || documentId === null) { res.status(400).json({ error: "Invalid id" }); return; }
    if (!await petAccess(petId, user, true)) { res.status(404).json({ error: "Pet not found or write access denied" }); return; }
    const doc = await db.get<{ storage_key: string }>("SELECT storage_key FROM pet_documents WHERE id = ? AND pet_id = ?", [documentId, petId]);
    if (!doc) { res.status(404).json({ error: "Document not found" }); return; }
    await db.run("DELETE FROM pet_documents WHERE id = ? AND pet_id = ?", [documentId, petId]);
    await unlink(path.join(DOCUMENT_ROOT, doc.storage_key)).catch(error => {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    });
    await writeAuditLog(user.id, "pet.document.delete", "pet_document", documentId, { petId }, req.ip ?? null);
    res.status(204).end();
});
