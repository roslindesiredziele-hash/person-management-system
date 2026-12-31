import request from "supertest";
import { beforeAll, beforeEach, describe, it, expect } from "vitest";
import app from "../server.ts";
import { db } from "../db.ts";
import { authHeader } from "./helpers.ts";

let auth: { Cookie: string; "X-CSRF-Token": string };
let ownerId: number;
let petId: number;

beforeAll(async () => {
    auth = await authHeader("pet_care_owner");
});

beforeEach(async () => {
    await db.exec("DELETE FROM people");
    await db.run("DELETE FROM sqlite_sequence WHERE name IN ('people', 'pets', 'health_records', 'weights')");
    const owner = await request(app).post("/api/persons").set(auth).send({
        name: "Grace", surname: "Hopper", age: 85
    });
    ownerId = owner.body.id;
    const pet = await request(app).post("/api/pets").set(auth).send({
        name: "Rex", species: "dog", ownerId
    });
    petId = pet.body.id;
});

const validRecord = {
    kind: "vaccination",
    title: "Annual vaccination",
    performedOn: "2026-01-15",
    nextDueOn: "2027-01-15",
    repeatEveryDays: 365,
    providerId: null,
    batchOrDose: "Batch A12",
    costCents: 4500,
    notes: "No adverse reaction",
};

describe("pet profiles", () => {
    it("reads and updates profile fields", async () => {
        const updated = await request(app).put(`/api/pets/${petId}/profile`).set(auth).send({
            birthDate: "2020-05-10",
            birthDateEstimated: true,
            sex: "female",
            neutered: true,
            microchipNumber: "985112000123456",
            colour: "Black and white",
            status: "active",
            notes: "Friendly pet",
        });
        expect(updated.status).toBe(200);
        expect(updated.body).toMatchObject({
            id: petId, birthDate: "2020-05-10", birthDateEstimated: true,
            sex: "female", neutered: true, microchipNumber: "985112000123456",
            colour: "Black and white", status: "active", notes: "Friendly pet"
        });
        const read = await request(app).get(`/api/pets/${petId}/profile`).set(auth);
        expect(read.status).toBe(200);
        expect(read.body.birthDate).toBe("2020-05-10");
        expect(read.body.birthDateEstimated).toBe(true);
        expect(read.body.neutered).toBe(true);
    });

    it("rejects invalid profile dates and enum values", async () => {
        expect((await request(app).put(`/api/pets/${petId}/profile`).set(auth).send({ birthDate: "2020-02-30" })).status).toBe(400);
        expect((await request(app).put(`/api/pets/${petId}/profile`).set(auth).send({ birthDate: "2999-01-01" })).status).toBe(400);
        expect((await request(app).put(`/api/pets/${petId}/profile`).set(auth).send({ sex: "other" })).status).toBe(400);
        expect((await request(app).put(`/api/pets/${petId}/profile`).set(auth).send({ status: "unknown" })).status).toBe(400);
        expect((await request(app).put(`/api/pets/${petId}/profile`).set(auth).send({ neutered: "yes" })).status).toBe(400);
        expect((await request(app).put(`/api/pets/${petId}/profile`).set(auth).send({ birthDateEstimated: true })).status).toBe(400);
        expect((await request(app).put(`/api/pets/${petId}/profile`).set(auth).send({ notes: "n".repeat(5001) })).status).toBe(400);
    });

    it("enforces microchip uniqueness within an account", async () => {
        const second = await request(app).post("/api/pets").set(auth).send({
            name: "Milo", species: "cat", ownerId
        });
        const profile = { microchipNumber: "985112000123456" };
        expect((await request(app).put(`/api/pets/${petId}/profile`).set(auth).send(profile)).status).toBe(200);
        expect((await request(app).put(`/api/pets/${second.body.id}/profile`).set(auth).send(profile)).status).toBe(409);
    });
});

describe("pet health records", () => {
    it("creates, lists, updates and deletes a record", async () => {
        const created = await request(app).post(`/api/pets/${petId}/records`).set(auth).send(validRecord);
        expect(created.status).toBe(201);
        expect(created.body).toMatchObject({
            petId, kind: "vaccination", title: "Annual vaccination", costCents: 4500
        });

        const listed = await request(app).get(`/api/pets/${petId}/records`).set(auth);
        expect(listed.status).toBe(200);
        expect(listed.body).toHaveLength(1);

        const updated = await request(app).put(`/api/pets/${petId}/records/${created.body.id}`)
            .set(auth).send({ ...validRecord, title: "Booster vaccination" });
        expect(updated.status).toBe(200);
        expect(updated.body.title).toBe("Booster vaccination");

        expect((await request(app).delete(`/api/pets/${petId}/records/${created.body.id}`).set(auth)).status).toBe(204);
        expect((await request(app).get(`/api/pets/${petId}/records`).set(auth)).body).toEqual([]);
    });

    it("rejects invalid kinds, dates, future performed dates and invalid numeric values", async () => {
        expect((await request(app).post(`/api/pets/${petId}/records`).set(auth).send({ ...validRecord, kind: "diagnosis" })).status).toBe(400);
        expect((await request(app).post(`/api/pets/${petId}/records`).set(auth).send({ ...validRecord, performedOn: "2025-02-30" })).status).toBe(400);
        expect((await request(app).post(`/api/pets/${petId}/records`).set(auth).send({ ...validRecord, performedOn: "2999-01-01" })).status).toBe(400);
        expect((await request(app).post(`/api/pets/${petId}/records`).set(auth).send({ ...validRecord, nextDueOn: "2025-01-01" })).status).toBe(400);
        expect((await request(app).post(`/api/pets/${petId}/records`).set(auth).send({ ...validRecord, costCents: -1 })).status).toBe(400);
        expect((await request(app).post(`/api/pets/${petId}/records`).set(auth).send({ ...validRecord, repeatEveryDays: 0 })).status).toBe(400);
    });

    it("requires authentication for profile, care record and weight endpoints", async () => {
        expect((await request(app).get(`/api/pets/${petId}/profile`)).status).toBe(401);
        expect((await request(app).post(`/api/pets/${petId}/records`).send(validRecord)).status).toBe(401);
        expect((await request(app).post(`/api/pets/${petId}/weights`).send({
            measuredOn: "2026-01-01", weightGrams: 10000
        })).status).toBe(401);
    });

    it("does not expose another account's pet or its records", async () => {
        const otherAuth = await authHeader("pet_care_other");
        expect((await request(app).get(`/api/pets/${petId}/records`).set(otherAuth)).status).toBe(404);
        expect((await request(app).post(`/api/pets/${petId}/records`).set(otherAuth).send(validRecord)).status).toBe(404);
    });

    it("cascades health records when a pet is deleted", async () => {
        await request(app).post(`/api/pets/${petId}/records`).set(auth).send(validRecord);
        await request(app).delete(`/api/pets/${petId}`).set(auth);
        const count = await db.get<{ count: number }>("SELECT COUNT(*) AS count FROM health_records WHERE pet_id = ?", petId);
        expect(count?.count).toBe(0);
    });
});

describe("pet weights", () => {
    it("adds and lists weights in chronological order", async () => {
        const first = await request(app).post(`/api/pets/${petId}/weights`).set(auth)
            .send({ measuredOn: "2026-01-01", weightGrams: 12500 });
        const second = await request(app).post(`/api/pets/${petId}/weights`).set(auth)
            .send({ measuredOn: "2026-02-01", weightGrams: 12700 });
        expect(first.status).toBe(201);
        expect(second.status).toBe(201);
        const listed = await request(app).get(`/api/pets/${petId}/weights`).set(auth);
        expect(listed.body.map((item: { weightGrams: number }) => item.weightGrams)).toEqual([12500, 12700]);
    });

    it("rejects invalid weights and duplicate pet/date entries", async () => {
        const payload = { measuredOn: "2026-01-01", weightGrams: 12500 };
        expect((await request(app).post(`/api/pets/${petId}/weights`).set(auth).send({ ...payload, weightGrams: 0 })).status).toBe(400);
        expect((await request(app).post(`/api/pets/${petId}/weights`).set(auth).send({ ...payload, measuredOn: "2026-02-30" })).status).toBe(400);
        expect((await request(app).post(`/api/pets/${petId}/weights`).set(auth).send(payload)).status).toBe(201);
        expect((await request(app).post(`/api/pets/${petId}/weights`).set(auth).send(payload)).status).toBe(409);
    });

    it("cascades weights when a pet is deleted", async () => {
        await request(app).post(`/api/pets/${petId}/weights`).set(auth)
            .send({ measuredOn: "2026-01-01", weightGrams: 12500 });
        await request(app).delete(`/api/pets/${petId}`).set(auth);
        const count = await db.get<{ count: number }>("SELECT COUNT(*) AS count FROM weights WHERE pet_id = ?", petId);
        expect(count?.count).toBe(0);
    });
});
