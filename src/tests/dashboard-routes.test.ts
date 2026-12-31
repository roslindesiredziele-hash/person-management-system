import request from "supertest";
import { beforeAll, beforeEach, describe, it, expect } from "vitest";
import app from "../server.ts";
import { db } from "../db.ts";
import { authHeader } from "./helpers.ts";

let auth: { Cookie: string; "X-CSRF-Token": string };
let ownerId: number;
let petId: number;

beforeAll(async () => {
    auth = await authHeader("dashboard_owner");
});

beforeEach(async () => {
    await db.exec("DELETE FROM people");
    await db.run("DELETE FROM sqlite_sequence WHERE name IN ('people', 'pets', 'health_records', 'weights')");
    const owner = await request(app).post("/api/persons").set(auth).send({
        name: "Ada", surname: "Lovelace", age: 36
    });
    ownerId = owner.body.id;
    const pet = await request(app).post("/api/pets").set(auth).send({
        name: "Rex", species: "dog", ownerId
    });
    petId = pet.body.id;
});

function today(): string {
    return new Date().toISOString().slice(0, 10);
}

function shiftDays(date: string, days: number): string {
    const value = new Date(`${date}T00:00:00.000Z`);
    value.setUTCDate(value.getUTCDate() + days);
    return value.toISOString().slice(0, 10);
}

async function addDueRecord(dueOn: string, repeatEveryDays: number | null = null) {
    return request(app).post(`/api/pets/${petId}/records`).set(auth).send({
        kind: "vaccination",
        title: "Care appointment",
        performedOn: shiftDays(dueOn, -10),
        nextDueOn: dueOn,
        repeatEveryDays,
    });
}

describe("care dashboard", () => {
    it("separates overdue and upcoming care through the inclusive window end", async () => {
        const overdueDate = shiftDays(today(), -1);
        const soonDate = shiftDays(today(), 5);
        const outsideDate = shiftDays(today(), 31);
        await addDueRecord(overdueDate);
        await addDueRecord(soonDate);
        await addDueRecord(outsideDate);

        const response = await request(app).get("/api/dashboard").set(auth);
        expect(response.status).toBe(200);
        expect(response.body.overdue.map((item: { dueOn: string }) => item.dueOn)).toEqual([overdueDate]);
        expect(response.body.dueSoon.map((item: { dueOn: string }) => item.dueOn)).toEqual([soonDate]);
        expect(response.body.counts).toEqual({ overdue: 1, dueSoon: 1 });
        expect(response.body.throughDate).toBe(shiftDays(today(), 30));
    });

    it("accepts a bounded custom window and rejects invalid day counts", async () => {
        await addDueRecord(shiftDays(today(), 6));
        expect((await request(app).get("/api/dashboard?days=5").set(auth)).body.dueSoon).toHaveLength(0);
        expect((await request(app).get("/api/dashboard?days=6").set(auth)).body.dueSoon).toHaveLength(1);
        expect((await request(app).get("/api/dashboard?days=0").set(auth)).status).toBe(400);
        expect((await request(app).get("/api/dashboard?days=91").set(auth)).status).toBe(400);
        expect((await request(app).get("/api/dashboard?days=abc").set(auth)).status).toBe(400);
    });

    it("requires authentication and scopes dashboard rows to the current account", async () => {
        await addDueRecord(shiftDays(today(), 1));
        expect((await request(app).get("/api/dashboard")).status).toBe(401);
        const other = await authHeader("dashboard_other");
        const response = await request(app).get("/api/dashboard").set(other);
        expect(response.status).toBe(200);
        expect(response.body.overdue).toEqual([]);
        expect(response.body.dueSoon).toEqual([]);
    });

    it("completes a repeating record once and creates the next due record", async () => {
        const created = await addDueRecord(today(), 30);
        const first = await request(app).post(`/api/dashboard/records/${created.body.id}/complete`).set(auth);
        expect(first.status).toBe(200);
        expect(first.body).toMatchObject({ completed: true, alreadyCompleted: false });
        expect(first.body.nextRecordId).toBeTypeOf("number");

        const second = await request(app).post(`/api/dashboard/records/${created.body.id}/complete`).set(auth);
        expect(second.status).toBe(200);
        expect(second.body).toMatchObject({
            completed: true, alreadyCompleted: true, nextRecordId: first.body.nextRecordId
        });

        const nextCount = await db.get<{ count: number }>(
            "SELECT COUNT(*) AS count FROM health_records WHERE pet_id = ? AND next_record_id IS NULL AND performed_on = ?",
            [petId, today()]
        );
        expect(nextCount?.count).toBe(1);
        const dashboard = await request(app).get("/api/dashboard").set(auth);
        expect(dashboard.body.dueSoon.some((item: { id: number }) => item.id === first.body.nextRecordId)).toBe(true);
    });

    it("handles concurrent completion requests without creating duplicate next records", async () => {
        const created = await addDueRecord(today(), 14);
        const [first, second] = await Promise.all([
            request(app).post(`/api/dashboard/records/${created.body.id}/complete`).set(auth),
            request(app).post(`/api/dashboard/records/${created.body.id}/complete`).set(auth),
        ]);
        expect(first.status).toBe(200);
        expect(second.status).toBe(200);
        expect(first.body.nextRecordId).toBe(second.body.nextRecordId);
        const count = await db.get<{ count: number }>(
            "SELECT COUNT(*) AS count FROM health_records WHERE pet_id = ? AND performed_on = ? AND repeat_every_days = 14",
            [petId, today()]
        );
        expect(count?.count).toBe(1);
    });

    it("does not create a repeat when the record has no interval", async () => {
        const created = await addDueRecord(today());
        const response = await request(app).post(`/api/dashboard/records/${created.body.id}/complete`).set(auth);
        expect(response.status).toBe(200);
        expect(response.body.nextRecordId).toBeNull();
    });

    it("rejects malformed identifiers and hides records belonging to another account", async () => {
        expect((await request(app).post("/api/dashboard/records/not-an-id/complete").set(auth)).status).toBe(400);
        const created = await addDueRecord(today(), 10);
        const other = await authHeader("dashboard_foreign");
        expect((await request(app).post(`/api/dashboard/records/${created.body.id}/complete`).set(other)).status).toBe(404);
    });
});
