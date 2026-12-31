import request from "supertest";
import { beforeAll, beforeEach, describe, it, expect } from "vitest";
import app from "../server.ts";
import { db } from "../db.ts";
import { authHeader } from "./helpers.ts";

const PASSWORD = "correct horse battery";
let auth: { Cookie: string; "X-CSRF-Token": string };
let userId: number;

beforeAll(async () => {
    auth = await authHeader("account_privacy_user");
    const user = await db.get<{ id: number }>("SELECT id FROM users WHERE username = ?", "account_privacy_user");
    userId = user!.id;
});

beforeEach(async () => {
    await db.run("DELETE FROM people WHERE created_by = ?", userId);
    await db.run("DELETE FROM notification_settings WHERE user_id = ?", userId);
    await db.run("DELETE FROM email_outbox WHERE user_id = ?", userId);
    await db.run("DELETE FROM reminders WHERE user_id = ?", userId);
    await db.run("DELETE FROM share_links WHERE created_by = ?", userId);
});

async function createOwnedPet(): Promise<{ petId: number }> {
    const person = await request(app).post("/api/persons").set(auth).send({
        name: "Privacy", surname: "Owner", age: 30
    });
    const pet = await request(app).post("/api/pets").set(auth).send({
        name: "PrivacyPet", species: "cat", ownerId: person.body.id
    });
    return { petId: pet.body.id };
}

describe("account data export", () => {
    it("exports owned data without password hashes or authentication secrets", async () => {
        const { petId } = await createOwnedPet();
        await request(app).post(`/api/pets/${petId}/records`).set(auth).send({
            kind: "vet_visit", title: "Check-up", performedOn: "2026-01-01"
        });
        const feed = await request(app).post("/api/calendar/feeds").set(auth).send({});
        const response = await request(app).get("/api/account/export").set(auth);
        expect(response.status).toBe(200);
        expect(response.headers["content-disposition"]).toContain("account-export.json");
        expect(response.body.account.username).toBe("account_privacy_user");
        expect(response.body.pets.some((pet: { id: number }) => pet.id === petId)).toBe(true);
        expect(response.body.healthRecords.some((record: { petId: number }) => record.petId === petId)).toBe(true);
        expect(response.body.calendarFeeds.some((item: { id: number }) => item.id === feed.body.id)).toBe(true);
        const serialized = JSON.stringify(response.body);
        expect(serialized).not.toContain("password_hash");
        expect(serialized).not.toContain("mfa_secret_enc");
        expect(serialized).not.toContain("token_hash");
    });
});

describe("account deletion", () => {
    it("requires the current password and removes owned data transactionally", async () => {
        const { petId } = await createOwnedPet();
        await request(app).post(`/api/pets/${petId}/records`).set(auth).send({
            kind: "vaccination", title: "Vaccination", performedOn: "2026-01-01"
        });
        await request(app).post(`/api/pets/${petId}/weights`).set(auth).send({
            measuredOn: "2026-01-01", weightGrams: 12000
        });
        await db.run(
            `INSERT INTO notification_settings (user_id, email, days_before, timezone, enabled)
             VALUES (?, 'delete@example.test', '[7,1]', 'UTC', 1)`,
            userId
        );
        await request(app).post(`/api/pets/${petId}/share-links`).set(auth).send({});
        const calendarFeed = await request(app).post("/api/calendar/feeds").set(auth).send({});

        expect((await request(app).delete("/api/account").set(auth).send({})).status).toBe(400);
        expect((await request(app).delete("/api/account").set(auth).send({ password: "wrong password" })).status).toBe(401);
        expect(await db.get("SELECT id FROM users WHERE id = ?", userId)).toBeTruthy();

        const deleted = await request(app).delete("/api/account").set(auth).send({ password: PASSWORD });
        expect(deleted.status).toBe(204);
        expect((await request(app).get("/api/auth/me").set(auth)).status).toBe(401);
        expect(await db.get("SELECT id FROM users WHERE id = ?", userId)).toBeUndefined();
        expect(await db.get("SELECT id FROM pets WHERE id = ?", petId)).toBeUndefined();
        expect(await db.get("SELECT id FROM health_records WHERE pet_id = ?", petId)).toBeUndefined();
        expect(await db.get("SELECT id FROM weights WHERE pet_id = ?", petId)).toBeUndefined();
        expect(await db.get("SELECT id FROM calendar_feeds WHERE id = ?", calendarFeed.body.id)).toBeUndefined();
        const audit = await db.get<{
            actor_user_id: number | null; entity_id: number | null;
            ip_address: string | null; metadata_json: string;
        }>(
            "SELECT actor_user_id, entity_id, ip_address, metadata_json FROM audit_log WHERE action = 'privacy.account_deleted' ORDER BY id DESC LIMIT 1"
        );
        expect(audit).toEqual({
            actor_user_id: null, entity_id: null, ip_address: null, metadata_json: "{}"
        });
    });

    it("prevents deletion of the last administrator account", async () => {
        const adminAuth = await authHeader("last_admin_privacy_user");
        const admin = await db.get<{ id: number }>("SELECT id FROM users WHERE username = ?", "last_admin_privacy_user");
        await db.run("UPDATE users SET role = 'admin', mfa_enabled = 1 WHERE id = ?", admin!.id);
        const response = await request(app).delete("/api/account").set(adminAuth).send({ password: PASSWORD });
        expect(response.status).toBe(409);
        expect(await db.get("SELECT id FROM users WHERE id = ?", admin!.id)).toBeTruthy();
    });
});

it("preserves account data when deletion would cascade-delete another account's pet", async () => {
    const testAuth = await authHeader("account_foreign_pet_test");
    const testUser = await db.get<{ id: number }>(
        "SELECT id FROM users WHERE username = ?",
        "account_foreign_pet_test"
    );
    const testUserId = testUser!.id;
    await db.run("DELETE FROM people WHERE created_by = ?", testUserId);

    const person = await request(app).post("/api/persons").set(testAuth).send({
        name: "Privacy", surname: "Owner", age: 30
    });
    const pet = await request(app).post("/api/pets").set(testAuth).send({
        name: "PrivacyPet", species: "cat", ownerId: person.body.id
    });
    const petId = pet.body.id;
    await request(app).post("/api/pets/" + petId + "/records").set(testAuth).send({
        kind: "vet_visit", title: "Keep on rollback", performedOn: "2026-01-01"
    });
    await request(app).post("/api/pets/" + petId + "/weights").set(testAuth).send({
        measuredOn: "2026-01-01", weightGrams: 12000
    });

    await authHeader("foreign_account_pet_owner_for_delete_test");
    const foreign = await db.get<{ id: number }>(
        "SELECT id FROM users WHERE username = ?",
        "foreign_account_pet_owner_for_delete_test"
    );
    const foreignPet = await db.get<{ id: number }>(
        \`INSERT INTO pets (name, species, owner_id, created_by)
         VALUES ('Foreign account pet', 'dog', ?, ?) RETURNING id\`,
        [person.body.id, foreign!.id]
    );

    const response = await request(app).delete("/api/account").set(testAuth).send({
        password: PASSWORD
    });

    expect(response.status).toBe(409);
    expect(await db.get("SELECT id FROM users WHERE id = ?", testUserId)).toBeTruthy();
    expect(await db.get("SELECT id FROM people WHERE id = ?", person.body.id)).toBeTruthy();
    expect(await db.get("SELECT id FROM pets WHERE id = ?", petId)).toBeTruthy();
    expect(await db.get("SELECT id FROM pets WHERE id = ?", foreignPet!.id)).toBeTruthy();
    expect(await db.get("SELECT id FROM health_records WHERE pet_id = ?", petId)).toBeTruthy();
    expect(await db.get("SELECT id FROM weights WHERE pet_id = ?", petId)).toBeTruthy();
});
