import request from "supertest";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import app from "../server.ts";
import { db } from "../db.ts";
import { authHeader } from "./helpers.ts";

let auth: { Cookie: string; "X-CSRF-Token": string };
let otherAuth: { Cookie: string; "X-CSRF-Token": string };
let petId: number;
let personId: number;

beforeAll(async () => {
    auth = await authHeader("care_owner");
    otherAuth = await authHeader("care_other");
});

beforeEach(async () => {
    await db.exec("DELETE FROM people");
    await db.run("DELETE FROM sqlite_sequence WHERE name IN ('people', 'pets', 'health_records', 'weights')");
    const person = await request(app).post("/api/persons").set(auth).send({
        name: "Ada", surname: "Lovelace", age: 36
    });
    personId = person.body.id;
    const pet = await request(app).post("/api/pets").set(auth).send({
        name: "Pixel", species: "cat", ownerId: personId
    });
    petId = pet.body.id;
});

const validRecord = {
    kind: "vaccination",
    title: "Core vaccination",
    performedOn: "2025-02-01",
    nextDueOn: "2026-02-01",
    repeatEveryDays: null,
    providerId: null,
    batchOrDose: "Batch A",
    costCents: 4500,
    notes: "No adverse reaction"
};

describe("pet health records", () => {
    it("creates, lists, updates and deletes a record", async () => {
        const created = await request(app).post(`/api/pets/${petId}/records`).set(auth).send(validRecord);
        expect(created.status).toBe(201);
        expect(created.body).toMatchObject({
            petId, kind: "vaccination", title: "Core vaccination",
            performedOn: "2025-02-01", costCents: 4500
        });
        expect((await request(app).get(`/api/pets/${petId}/records`).set(auth)).body).toHaveLength(1);
        const updated = await request(app).put(`/api/pets/${petId}/records/${created.body.id}`)
            .set(auth).send({ ...validRecord, title: "Annual vaccination" });
        expect(updated.status).toBe(200);
        expect(updated.body.title).toBe("Annual vaccination");
        expect((await request(app).delete(`/api/pets/${petId}/records/${created.body.id}`).set(auth)).status).toBe(204);
        expect((await request(app).get(`/api/pets/${petId}/records`).set(auth)).body).toEqual([]);
    });

    it("validates kinds, dates, ordering, lengths and numeric ranges", async () => {
        const invalid = [
            { ...validRecord, kind: "diagnosis" },
            { ...validRecord, title: " " },
            { ...validRecord, title: "x".repeat(121) },
            { ...validRecord, performedOn: "2025-02-30" },
            { ...validRecord, performedOn: "2099-01-01" },
            { ...validRecord, nextDueOn: "2025-01-31" },
            { ...validRecord, repeatEveryDays: 0 },
            { ...validRecord, providerId: -1 },
            { ...validRecord, batchOrDose: "x".repeat(121) },
            { ...validRecord, costCents: -1 },
            { ...validRecord, notes: "x".repeat(2001) },
            { ...validRecord, notes: "bad\nnotes" }
        ];
        for (const body of invalid) {
            expect((await request(app).post(`/api/pets/${petId}/records`).set(auth).send(body)).status).toBe(400);
        }
    });

    it("rejects a provider outside the caller's ownership scope", async () => {
        const otherPerson = await request(app).post("/api/persons").set(otherAuth).send({
            name: "Other", surname: "Owner", age: 30
        });
        expect(otherPerson.status).toBe(201);
        const result = await request(app).post(`/api/pets/${petId}/records`).set(auth)
            .send({ ...validRecord, providerId: otherPerson.body.id });
        expect(result.status).toBe(400);
    });

    it("does not expose another account's pet records", async () => {
        const created = await request(app).post(`/api/pets/${petId}/records`).set(auth).send(validRecord);
        expect(created.status).toBe(201);
        expect((await request(app).get(`/api/pets/${petId}/records`).set(otherAuth)).status).toBe(404);
        expect((await request(app).put(`/api/pets/${petId}/records/${created.body.id}`).set(otherAuth).send(validRecord)).status).toBe(404);
        expect((await request(app).delete(`/api/pets/${petId}/records/${created.body.id}`).set(otherAuth)).status).toBe(404);
    });

    it("requires authentication and validates route identifiers", async () => {
        expect((await request(app).get(`/api/pets/${petId}/records`)).status).toBe(401);
        expect((await request(app).get("/api/pets/not-an-id/records").set(auth)).status).toBe(400);
        expect((await request(app).get("/api/pets/999999/records").set(auth)).status).toBe(404);
    });
});

describe("pet weight history", () => {
    it("adds and lists weight measurements in date order", async () => {
        const first = await request(app).post(`/api/pets/${petId}/weights`).set(auth)
            .send({ measuredOn: "2025-01-01", weightGrams: 4200 });
        const second = await request(app).post(`/api/pets/${petId}/weights`).set(auth)
            .send({ measuredOn: "2025-02-01", weightGrams: 4350 });
        expect(first.status).toBe(201);
        expect(second.status).toBe(201);
        const listed = await request(app).get(`/api/pets/${petId}/weights`).set(auth);
        expect(listed.body.map((row: { measuredOn: string }) => row.measuredOn))
            .toEqual(["2025-01-01", "2025-02-01"]);
    });

    it("rejects invalid weights, future dates and duplicate dates", async () => {
        const invalid = [
            { measuredOn: "2025-02-30", weightGrams: 4000 },
            { measuredOn: "2099-01-01", weightGrams: 4000 },
            { measuredOn: "2025-01-01", weightGrams: 0 },
            { measuredOn: "2025-01-01", weightGrams: 1.5 },
            { measuredOn: "2025-01-01", weightGrams: 1_000_000_001 }
        ];
        for (const body of invalid) {
            expect((await request(app).post(`/api/pets/${petId}/weights`).set(auth).send(body)).status).toBe(400);
        }
        await request(app).post(`/api/pets/${petId}/weights`).set(auth)
            .send({ measuredOn: "2025-01-01", weightGrams: 4200 });
        expect((await request(app).post(`/api/pets/${petId}/weights`).set(auth)
            .send({ measuredOn: "2025-01-01", weightGrams: 4300 })).status).toBe(409);
    });

    it("deletes a weight entry and protects it from other accounts", async () => {
        const created = await request(app).post(`/api/pets/${petId}/weights`).set(auth)
            .send({ measuredOn: "2025-01-01", weightGrams: 4200 });
        expect((await request(app).delete(`/api/pets/${petId}/weights/${created.body.id}`).set(otherAuth)).status).toBe(404);
        expect((await request(app).delete(`/api/pets/${petId}/weights/${created.body.id}`).set(auth)).status).toBe(204);
    });

    it("cascades care history when its pet is deleted", async () => {
        await request(app).post(`/api/pets/${petId}/records`).set(auth).send(validRecord);
        await request(app).post(`/api/pets/${petId}/weights`).set(auth)
            .send({ measuredOn: "2025-01-01", weightGrams: 4200 });
        expect((await request(app).delete(`/api/pets/${petId}`).set(auth)).status).toBe(200);
        expect((await db.get<{ count: number }>("SELECT COUNT(*) AS count FROM health_records WHERE pet_id = ?", petId))?.count).toBe(0);
        expect((await db.get<{ count: number }>("SELECT COUNT(*) AS count FROM weights WHERE pet_id = ?", petId))?.count).toBe(0);
    });
});
