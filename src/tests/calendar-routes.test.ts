import { createHash } from "node:crypto";
import request from "supertest";
import { afterEach, beforeAll, beforeEach, describe, it, expect, vi } from "vitest";
import app from "../server.ts";
import { db } from "../db.ts";
import { authHeader } from "./helpers.ts";
import { addCalendarDays } from "../care/dashboard.ts";

let auth: { Cookie: string; "X-CSRF-Token": string };
let userId: number;
let petId: number;

beforeAll(async () => {
    auth = await authHeader("calendar_feed_user");
    const user = await db.get<{ id: number }>("SELECT id FROM users WHERE username = ?", "calendar_feed_user");
    userId = user!.id;
});

afterEach(() => vi.unstubAllEnvs());

beforeEach(async () => {
    await db.run("DELETE FROM calendar_feeds WHERE user_id = ?", userId);
    await db.run("DELETE FROM people WHERE created_by = ?", userId);
    const person = await request(app).post("/api/persons").set(auth).send({
        name: "Calendar", surname: "Owner", age: 30
    });
    const pet = await request(app).post("/api/pets").set(auth).send({
        name: "Milo", species: "cat", ownerId: person.body.id
    });
    petId = pet.body.id;
    const today = new Date().toISOString().slice(0, 10);
    await db.run(
        `INSERT INTO health_records
         (pet_id, kind, title, performed_on, next_due_on, cost_cents, notes, created_by)
         VALUES (?, 'vaccination', ?, ?, ?, 25000, 'private owner notes', ?)`,
        [petId, "Annual, check;\\ review", today, addCalendarDays(today, 30), userId]
    );
});

describe("private iCalendar feeds", () => {
    it("creates a 256-bit feed token but stores only its hash", async () => {
        const created = await request(app).post("/api/calendar/feeds").set(auth).send({ expiresInDays: 30 });
        expect(created.status).toBe(201);
        expect(created.body.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
        expect(created.body.path).toBe(`/api/calendar/${created.body.token}.ics`);
        expect(created.body.url).toContain(created.body.path);
        const row = await db.get<{ token_hash: string }>(
            "SELECT token_hash FROM calendar_feeds WHERE id = ?", created.body.id
        );
        expect(row?.token_hash).toBe(createHash("sha256").update(created.body.token).digest("hex"));
        expect(row?.token_hash).not.toBe(created.body.token);
    });

    it("exports escaped, folded due-date events without private notes or costs", async () => {
        const today = new Date().toISOString().slice(0, 10);
        await db.run(
            `INSERT INTO health_records
             (pet_id, kind, title, performed_on, next_due_on, created_by)
             VALUES (?, 'test', ?, ?, ?, ?)`,
            [petId, "é".repeat(100), today, addCalendarDays(today, 60), userId]
        );
        await db.run(
            `INSERT INTO health_records
             (pet_id, kind, title, performed_on, next_due_on, completed_at, created_by)
             VALUES (?, 'vaccination', 'Completed event', ?, ?, ?, ?)`,
            [petId, today, addCalendarDays(today, 30), new Date().toISOString(), userId]
        );
        const created = await request(app).post("/api/calendar/feeds").set(auth).send({});
        const response = await request(app).get(created.body.path);
        expect(response.status).toBe(200);
        expect(response.headers["content-type"]).toContain("text/calendar");
        expect(response.headers["content-disposition"]).toContain("pet-care.ics");
        expect(response.headers["cache-control"]).toBe("no-store");
        expect(response.text).toContain("BEGIN:VCALENDAR");
        expect(response.text.match(/BEGIN:VEVENT/g)?.length).toBe(2);
        expect(response.text).toContain("SUMMARY:Milo: Annual\\, check\\;\\\\ review");
        expect(response.text).toContain("\r\n ");
        expect(response.text).not.toContain("private owner notes");
        expect(response.text).not.toContain("25000");
        expect(response.text).toContain("DTSTART;VALUE=DATE:");
        expect(response.text.endsWith("\r\n")).toBe(true);
        for (const line of response.text.split("\r\n").filter(Boolean)) {
            expect(Buffer.byteLength(line, "utf8")).toBeLessThanOrEqual(75);
        }
        const feed = await db.get<{ last_used_at: string | null }>(
            "SELECT last_used_at FROM calendar_feeds WHERE id = ?", created.body.id
        );
        expect(feed?.last_used_at).toBeTruthy();
    });

    it("rejects insecure public origins in production before inserting a feed", async () => {
        vi.stubEnv("NODE_ENV", "production");
        vi.stubEnv("APP_PUBLIC_URL", "http://app.example.test");
        const response = await request(app).post("/api/calendar/feeds").set(auth).send({});
        expect(response.status).toBe(500);
        const count = await db.get<{ count: number }>(
            "SELECT COUNT(*) AS count FROM calendar_feeds WHERE user_id = ?", userId
        );
        expect(count?.count).toBe(0);
    });

    it("lists metadata without tokens, revokes feeds and enforces expiry bounds", async () => {
        expect((await request(app).post("/api/calendar/feeds").set(auth).send({ expiresInDays: 0 })).status).toBe(400);
        expect((await request(app).post("/api/calendar/feeds").set(auth).send({ expiresInDays: 91 })).status).toBe(400);
        const created = await request(app).post("/api/calendar/feeds").set(auth).send({});
        const listed = await request(app).get("/api/calendar/feeds").set(auth);
        expect(listed.status).toBe(200);
        expect(listed.body[0].id).toBe(created.body.id);
        expect(listed.body[0].token).toBeUndefined();
        expect((await request(app).delete(`/api/calendar/feeds/${created.body.id}`).set(auth)).status).toBe(204);
        expect((await request(app).get(created.body.path)).status).toBe(404);
    });

    it("rejects expired and foreign feed management", async () => {
        const created = await request(app).post("/api/calendar/feeds").set(auth).send({});
        await db.run("UPDATE calendar_feeds SET expires_at = '2000-01-01T00:00:00.000Z' WHERE id = ?", created.body.id);
        expect((await request(app).get(created.body.path)).status).toBe(404);

        const other = await authHeader("calendar_foreign_user");
        expect((await request(app).get("/api/calendar/feeds").set(other)).body).toEqual([]);
        expect((await request(app).delete(`/api/calendar/feeds/${created.body.id}`).set(other)).status).toBe(404);
    });
});
