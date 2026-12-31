import { createHash } from "node:crypto";
import request from "supertest";
import { beforeAll, beforeEach, describe, it, expect } from "vitest";
import app from "../server.ts";
import { db } from "../db.ts";
import { authHeader } from "./helpers.ts";

let auth: { Cookie: string; "X-CSRF-Token": string };
let userId: number;
let ownerId: number;
let petId: number;

beforeAll(async () => {
    auth = await authHeader("share_owner");
    const user = await db.get<{ id: number }>("SELECT id FROM users WHERE username = ?", "share_owner");
    userId = user!.id;
});

beforeEach(async () => {
    await db.run("DELETE FROM people WHERE created_by = ?", userId);
    await db.run("DELETE FROM share_links WHERE created_by = ?", userId);
    const person = await request(app).post("/api/persons").set(auth).send({
        name: "Katherine", surname: "Johnson", age: 101
    });
    ownerId = person.body.id;
    const pet = await request(app).post("/api/pets").set(auth).send({
        name: "Milo", species: "cat", ownerId
    });
    petId = pet.body.id;
});

describe("expiring pet share links", () => {
    it("creates a 256-bit token but stores only its SHA-256 hash", async () => {
        const created = await request(app).post(`/api/pets/${petId}/share-links`).set(auth)
            .send({ expiresInDays: 7 });
        expect(created.status).toBe(201);
        expect(created.body.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
        expect(created.body.path).toBe(`/api/shared/${created.body.token}`);
        const row = await db.get<{ token_hash: string }>(
            "SELECT token_hash FROM share_links WHERE id = ?", created.body.id
        );
        const expected = createHash("sha256").update(created.body.token).digest("hex");
        expect(row?.token_hash).toBe(expected);
        expect(row?.token_hash).not.toBe(created.body.token);
    });

    it("serves a limited read-only summary and updates last-used time", async () => {
        await db.run(
            `UPDATE pets SET birth_date = '2020-01-01', notes = 'private owner note' WHERE id = ?`,
            petId
        );
        await db.run(
            `INSERT INTO health_records
             (pet_id, kind, title, performed_on, next_due_on, cost_cents, notes, created_by)
             VALUES (?, 'vaccination', 'Annual vaccination', '2026-01-01', '2027-01-01', 9900, 'private record note', ?)`,
            [petId, userId]
        );
        const created = await request(app).post(`/api/pets/${petId}/share-links`).set(auth).send({});
        const shared = await request(app).get(created.body.path);
        expect(shared.status).toBe(200);
        expect(shared.headers["cache-control"]).toBe("no-store");
        expect(shared.body.pet).toMatchObject({ name: "Milo", species: "cat", birthDate: "2020-01-01" });
        expect(shared.body.pet.notes).toBeUndefined();
        expect(shared.body.records[0]).toMatchObject({ title: "Annual vaccination", kind: "vaccination" });
        expect(shared.body.records[0].notes).toBeUndefined();
        expect(shared.body.records[0].costCents).toBeUndefined();
        const link = await db.get<{ last_used_at: string | null }>(
            "SELECT last_used_at FROM share_links WHERE id = ?", created.body.id
        );
        expect(link?.last_used_at).toBeTruthy();
    });

    it("lists link metadata without exposing tokens and revokes a link", async () => {
        const created = await request(app).post(`/api/pets/${petId}/share-links`).set(auth).send({});
        const listed = await request(app).get(`/api/pets/${petId}/share-links`).set(auth);
        expect(listed.status).toBe(200);
        expect(listed.body[0].id).toBe(created.body.id);
        expect(listed.body[0].token).toBeUndefined();
        expect((await request(app).delete(`/api/pets/${petId}/share-links/${created.body.id}`).set(auth)).status).toBe(204);
        expect((await request(app).get(created.body.path)).status).toBe(404);
    });

    it("rejects invalid expiry windows and foreign pet access", async () => {
        expect((await request(app).post(`/api/pets/${petId}/share-links`).set(auth).send({ expiresInDays: 0 })).status).toBe(400);
        expect((await request(app).post(`/api/pets/${petId}/share-links`).set(auth).send({ expiresInDays: 31 })).status).toBe(400);
        const other = await authHeader("share_foreign");
        expect((await request(app).post(`/api/pets/${petId}/share-links`).set(other).send({})).status).toBe(404);
        expect((await request(app).get("/api/shared/not-a-token")).status).toBe(404);
    });

    it("rejects expired links", async () => {
        const created = await request(app).post(`/api/pets/${petId}/share-links`).set(auth).send({});
        await db.run("UPDATE share_links SET expires_at = '2000-01-01T00:00:00.000Z' WHERE id = ?", created.body.id);
        expect((await request(app).get(created.body.path)).status).toBe(404);
    });
});
