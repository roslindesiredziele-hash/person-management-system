import request from "supertest";
import { beforeAll, beforeEach, describe, it, expect } from "vitest";
import app from "../server.ts";
import { db } from "../db.ts";
import { authHeader } from "./helpers.ts";

let ownerAuth: { Cookie: string; "X-CSRF-Token": string };
let viewerAuth: { Cookie: string; "X-CSRF-Token": string };
let editorAuth: { Cookie: string; "X-CSRF-Token": string };
let petId: number;

beforeAll(async () => {
    ownerAuth = await authHeader("household_owner");
    viewerAuth = await authHeader("household_viewer");
    editorAuth = await authHeader("household_editor");
});

beforeEach(async () => {
    await db.exec("DELETE FROM people");
    const person = await request(app).post("/api/persons").set(ownerAuth).send({
        name: "Household", surname: "Owner", age: 35
    });
    const pet = await request(app).post("/api/pets").set(ownerAuth).send({
        name: "Milo", species: "cat", ownerId: person.body.id
    });
    petId = pet.body.id;
});

describe("household access", () => {
    it("lists shared pets, enforces viewer/editor roles and revokes access", async () => {
        const grant = await request(app).post(`/api/pets/${petId}/household`).set(ownerAuth)
            .send({ username: "household_viewer", role: "viewer" });
        expect(grant.status).toBe(201);
        expect(grant.body.username).toBe("household_viewer");
        expect((await request(app).get("/api/pets").set(viewerAuth)).body.map((p: { id: number }) => p.id)).toContain(petId);
        expect((await request(app).get(`/api/pets/${petId}/profile`).set(viewerAuth)).status).toBe(200);
        expect((await request(app).post(`/api/pets/${petId}/weights`).set(viewerAuth)
            .send({ measuredOn: "2026-01-01", weightGrams: 5000 })).status).toBe(404);

        await request(app).post(`/api/pets/${petId}/household`).set(ownerAuth)
            .send({ username: "household_viewer", role: "editor" });
        expect((await request(app).post(`/api/pets/${petId}/weights`).set(viewerAuth)
            .send({ measuredOn: "2026-01-02", weightGrams: 5100 })).status).toBe(201);

        const household = await request(app).get(`/api/pets/${petId}/household`).set(ownerAuth);
        const memberId = household.body.members.find((m: { username: string }) => m.username === "household_viewer").userId;
        expect((await request(app).delete(`/api/pets/${petId}/household/${memberId}`).set(ownerAuth)).status).toBe(204);
        expect((await request(app).get(`/api/pets/${petId}`).set(viewerAuth)).status).toBe(404);
    });

    it("revokes existing household grants when an administrator transfers ownership", async () => {
        await request(app).post(`/api/pets/${petId}/household`).set(ownerAuth)
            .send({ username: "household_viewer", role: "viewer" });
        const adminAuth = await authHeader("household_admin");
        const admin = await db.get<{ id: number }>("SELECT id FROM users WHERE username = ?", "household_admin");
        await db.run("UPDATE users SET role = ?, mfa_enabled = 1 WHERE id = ?", ["admin", admin!.id]);
        const transfer = await request(app).patch(`/api/pets/${petId}/ownership`).set(adminAuth)
            .send({ newOwnerId: admin!.id });
        expect(transfer.status).toBe(204);
        expect((await request(app).get(`/api/pets/${petId}`).set(viewerAuth)).status).toBe(404);
        expect((await request(app).get(`/api/pets/${petId}/household`).set(adminAuth)).body.currentRole).toBe("owner");
    });
    it("includes shared care in the dashboard and restricts completion to editors", async () => {
        const owner = await db.get<{ created_by: number }>("SELECT created_by FROM pets WHERE id = ?", petId);
        const record = await db.get<{ id: number }>(
            "INSERT INTO health_records (pet_id, kind, title, performed_on, next_due_on, repeat_every_days, created_by) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id",
            [petId, "vaccination", "Household due item", "2026-12-01", "2027-01-05", 30, owner!.created_by]
        );
        await request(app).post(`/api/pets/${petId}/household`).set(ownerAuth)
            .send({ username: "household_viewer", role: "viewer" });
        const dashboard = await request(app).get("/api/dashboard?days=30").set(viewerAuth);
        expect(dashboard.status).toBe(200);
        expect([...dashboard.body.overdue, ...dashboard.body.dueSoon].some((item: { id: number }) => item.id === record!.id)).toBe(true);
        expect((await request(app).post(`/api/dashboard/records/${record!.id}/complete`).set(viewerAuth)).status).toBe(404);
        await request(app).post(`/api/pets/${petId}/household`).set(ownerAuth)
            .send({ username: "household_viewer", role: "editor" });
        expect((await request(app).post(`/api/dashboard/records/${record!.id}/complete`).set(viewerAuth)).status).toBe(200);
    });
    it("keeps shared records when an editor account is deleted", async () => {
        const deleteEditorAuth = await authHeader("hdel_editor");
        await request(app).post(`/api/pets/${petId}/household`).set(ownerAuth)
            .send({ username: "hdel_editor", role: "editor" });
        const course = await request(app).post(`/api/pets/${petId}/medication-courses`).set(deleteEditorAuth)
            .send({ medicationName: "Shared course", startOn: "2026-12-01" });
        expect(course.status).toBe(201);
        const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAX+XDSwAAAABJRU5ErkJggg==", "base64");
        const upload = await request(app).post(`/api/pets/${petId}/documents`).set(deleteEditorAuth)
            .attach("file", png, { filename: "shared.png", contentType: "image/png" });
        expect(upload.status).toBe(201);
        const deleted = await request(app).delete("/api/account").set(deleteEditorAuth).send({ password: "correct horse battery" });
        expect(deleted.status).toBe(204);
        expect((await request(app).get(`/api/pets/${petId}/medication-courses`).set(ownerAuth)).body).toHaveLength(1);
        expect((await request(app).get(`/api/pets/${petId}/documents`).set(ownerAuth)).body).toHaveLength(1);
        const members = await request(app).get(`/api/pets/${petId}/household`).set(ownerAuth);
        expect(members.body.members.some((member: { username: string }) => member.username === "hdel_editor")).toBe(false);
    });
    it("allows only the owner to manage membership", async () => {
        await request(app).post(`/api/pets/${petId}/household`).set(ownerAuth)
            .send({ username: "household_editor", role: "editor" });
        expect((await request(app).post(`/api/pets/${petId}/household`).set(editorAuth)
            .send({ username: "household_viewer", role: "viewer" })).status).toBe(403);
    });
});

describe("medication courses and dose records", () => {
    it("creates, lists, updates and deletes a course and its dose records", async () => {
        const created = await request(app).post(`/api/pets/${petId}/medication-courses`).set(ownerAuth)
            .send({ medicationName: "Example medicine", instructions: "Take with food\nMorning and evening\tif needed", startOn: "2026-12-01", endOn: "2026-12-10" });
        expect(created.status).toBe(201);
        expect(created.body.instructions).toBe("Take with food\nMorning and evening\tif needed");
        const courseId = created.body.id;
        const listed = await request(app).get(`/api/pets/${petId}/medication-courses`).set(ownerAuth);
        expect(listed.body).toHaveLength(1);
        expect((await request(app).put(`/api/pets/${petId}/medication-courses/${courseId}`).set(ownerAuth)
            .send({ medicationName: "Updated name", instructions: "", startOn: "2026-12-01", endOn: null })).status).toBe(200);

        const dose = await request(app).post(`/api/pets/${petId}/medication-courses/${courseId}/doses`).set(ownerAuth)
            .send({ scheduledAt: "2026-12-02T09:00:00Z", amount: "1 tablet", administeredAt: null, notes: "Morning dose\nAfter breakfast\twith water" });
        expect(dose.status).toBe(201);
        expect(dose.body.notes).toBe("Morning dose\nAfter breakfast\twith water");
        expect((await request(app).post(`/api/pets/${petId}/medication-courses/${courseId}/doses`).set(ownerAuth)
            .send({ scheduledAt: "2026-12-02T09:00:00Z", amount: "1 tablet" })).status).toBe(409);
        expect((await request(app).get(`/api/pets/${petId}/medication-courses/${courseId}/doses`).set(ownerAuth)).body).toHaveLength(1);
        const otherPet = await db.get<{ id: number }>("INSERT INTO pets (name, species, owner_id, created_by) SELECT 'Other', 'cat', owner_id, created_by FROM pets WHERE id = ? RETURNING id", petId);
        const otherCourse = await request(app).post(`/api/pets/${otherPet!.id}/medication-courses`).set(ownerAuth)
            .send({ medicationName: "Other course", startOn: "2026-12-01" });
        const otherDose = await request(app).post(`/api/pets/${otherPet!.id}/medication-courses/${otherCourse.body.id}/doses`).set(ownerAuth)
            .send({ scheduledAt: "2026-12-03T09:00:00Z", amount: "1 unit" });
        expect((await request(app).put(`/api/pets/${petId}/medication-courses/${otherCourse.body.id}/doses/${otherDose.body.id}`).set(ownerAuth)
            .send({ scheduledAt: "2026-12-03T09:00:00Z", amount: "2 units" })).status).toBe(404);
        expect((await request(app).put(`/api/pets/${petId}/medication-courses/${courseId}/doses/${dose.body.id}`).set(ownerAuth)
            .send({ scheduledAt: "2026-12-02T09:00:00Z", amount: "2 tablets", administeredAt: "2026-12-02T09:05:00Z" })).status).toBe(200);
        expect((await request(app).delete(`/api/pets/${petId}/medication-courses/${courseId}/doses/${dose.body.id}`).set(ownerAuth)).status).toBe(204);
        expect((await request(app).delete(`/api/pets/${petId}/medication-courses/${courseId}`).set(ownerAuth)).status).toBe(204);
    });

    it("rejects malformed course dates and dose timestamps", async () => {
        expect((await request(app).post(`/api/pets/${petId}/medication-courses`).set(ownerAuth)
            .send({ medicationName: "Medicine", startOn: "2026-02-30" })).status).toBe(400);
        const course = await request(app).post(`/api/pets/${petId}/medication-courses`).set(ownerAuth)
            .send({ medicationName: "Medicine", startOn: "2026-12-01" });
        expect((await request(app).post(`/api/pets/${petId}/medication-courses/${course.body.id}/doses`).set(ownerAuth)
            .send({ scheduledAt: "not-a-date", amount: "one" })).status).toBe(400);
    });
});

describe("private pet documents", () => {
    it("accepts supported files and enforces access for download and deletion", async () => {
        await request(app).post(`/api/pets/${petId}/household`).set(ownerAuth)
            .send({ username: "household_viewer", role: "viewer" });
        const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAX+XDSwAAAABJRU5ErkJggg==", "base64");
        const uploaded = await request(app).post(`/api/pets/${petId}/documents`).set(ownerAuth)
            .attach("file", png, { filename: "../private scan.png", contentType: "image/png" });
        expect(uploaded.status).toBe(201);
        expect(uploaded.body.filename).toBe("private scan.png");
        const documentId = uploaded.body.id;
        const download = await request(app).get(`/api/pets/${petId}/documents/${documentId}/download`).set(ownerAuth);
        expect(download.status).toBe(200);
        expect(download.headers["content-type"]).toContain("image/png");
        expect(download.headers["x-content-type-options"]).toBe("nosniff");
        expect(download.headers["content-disposition"]).toBe(`attachment; filename="document-${documentId}"`);
        expect((await request(app).get(`/api/pets/${petId}/documents`).set(viewerAuth)).status).toBe(200);
        expect((await request(app).get(`/api/pets/${petId}/documents/${documentId}/download`).set(editorAuth)).status).toBe(404);
        expect((await request(app).delete(`/api/pets/${petId}/documents/${documentId}`).set(viewerAuth)).status).toBe(404);
        expect((await request(app).delete(`/api/pets/${petId}/documents/${documentId}`).set(ownerAuth)).status).toBe(204);
    });

    it("rolls back the document row when audit logging fails", async () => {
        await db.exec("CREATE TRIGGER fail_document_audit BEFORE INSERT ON audit_log WHEN NEW.action = 'pet.document.upload' BEGIN SELECT RAISE(ABORT, 'audit unavailable'); END");
        try {
            const upload = await request(app).post(`/api/pets/${petId}/documents`).set(ownerAuth)
                .attach("file", Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAX+XDSwAAAABJRU5ErkJggg==", "base64"), { filename: "audit-failure.png", contentType: "image/png" });
            expect(upload.status).toBe(500);
            const row = await db.get<{ count: number }>("SELECT COUNT(*) AS count FROM pet_documents WHERE pet_id = ?", petId);
            expect(row?.count).toBe(0);
        } finally {
            await db.exec("DROP TRIGGER IF EXISTS fail_document_audit");
        }
    });

    it("rejects truncated files even when their signatures look valid", async () => {
        const truncated = await request(app).post(`/api/pets/${petId}/documents`).set(ownerAuth)
            .attach("file", Buffer.from([137,80,78,71,13,10,26,10,0,0,0,0]), { filename: "truncated.png", contentType: "image/png" });
        expect(truncated.status).toBe(415);
    });

    it("rejects files whose signature and declared MIME type are not allowed", async () => {
        const uploaded = await request(app).post(`/api/pets/${petId}/documents`).set(ownerAuth)
            .attach("file", Buffer.from("<html>not a PDF</html>"), { filename: "malware.pdf", contentType: "application/pdf" });
        expect(uploaded.status).toBe(415);
    });
});
