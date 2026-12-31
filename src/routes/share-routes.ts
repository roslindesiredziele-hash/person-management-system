import { createHash, randomBytes } from "node:crypto";
import { Router } from "express";
import type { Request, Response } from "express";
import { db } from "../db.ts";
import { requireAuth } from "../auth/middleware.ts";
import { rateLimit } from "../auth/rate-limit.ts";
import { writeAuditLog } from "../security/audit.ts";
import { parseId } from "../query.ts";

export const shareRouter = Router();
shareRouter.use(requireAuth);
const createShareLimiter = rateLimit(10, 60 * 60 * 1000, "share-create");

export const publicShareRouter = Router();
publicShareRouter.use(rateLimit(60, 15 * 60 * 1000, "public-share"));

type SessionUser = { id: number; role: "user" | "admin" };

function tokenHash(token: string): string {
    return createHash("sha256").update(token).digest("hex");
}

async function visiblePet(petId: number, user: SessionUser): Promise<boolean> {
    const pet = await db.get<{ id: number }>(
        "SELECT id FROM pets WHERE id = ? AND (created_by = ? OR ? = 'admin')",
        [petId, user.id, user.role]
    );
    return Boolean(pet);
}

shareRouter.get("/:petId/share-links", async (req: Request, res: Response) => {
    const petId = parseId(req.params.petId);
    if (petId === null) { res.status(400).json({ error: "wrong pet id" }); return; }
    const user = res.locals.user as SessionUser;
    if (!await visiblePet(petId, user)) { res.status(404).json({ error: "Pet not found" }); return; }
    const links = await db.all(
        `SELECT id, scope, expires_at AS expiresAt, revoked_at AS revokedAt,
                last_used_at AS lastUsedAt, created_at AS createdAt
         FROM share_links WHERE pet_id = ? AND (created_by = ? OR ? = 'admin')
         ORDER BY id DESC`,
        [petId, user.id, user.role]
    );
    res.json(links);
});

shareRouter.post("/:petId/share-links", createShareLimiter, async (req: Request, res: Response) => {
    const petId = parseId(req.params.petId);
    if (petId === null) { res.status(400).json({ error: "wrong pet id" }); return; }
    const user = res.locals.user as SessionUser;
    if (!await visiblePet(petId, user)) { res.status(404).json({ error: "Pet not found" }); return; }
    const rawDays = req.body?.expiresInDays;
    const days = rawDays === undefined ? 7 : rawDays;
    if (typeof days !== "number" || !Number.isSafeInteger(days) || days < 1 || days > 30) {
        res.status(400).json({ error: "expiresInDays must be an integer from 1 to 30" });
        return;
    }
    const token = randomBytes(32).toString("base64url");
    const expiresAt = new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
    const inserted = await db.get<{ id: number }>(
        "INSERT INTO share_links (pet_id, token_hash, scope, expires_at, created_by) VALUES (?, ?, 'summary', ?, ?) RETURNING id",
        [petId, tokenHash(token), expiresAt, user.id]
    );
    await writeAuditLog(user.id, "privacy.share_link_created", "pet", petId,
        { shareLinkId: inserted!.id, expiresInDays: days }, req.ip ?? null);
    res.status(201).json({
        id: inserted!.id,
        expiresAt,
        scope: "summary",
        path: `/api/shared/${token}`,
        token,
    });
});

shareRouter.delete("/:petId/share-links/:linkId", async (req: Request, res: Response) => {
    const petId = parseId(req.params.petId);
    const linkId = parseId(req.params.linkId);
    if (petId === null || linkId === null) { res.status(400).json({ error: "wrong id" }); return; }
    const user = res.locals.user as SessionUser;
    if (!await visiblePet(petId, user)) { res.status(404).json({ error: "Pet not found" }); return; }
    const revokedAt = new Date().toISOString();
    const result = await db.run(
        `UPDATE share_links SET revoked_at = ?
         WHERE id = ? AND pet_id = ? AND revoked_at IS NULL AND (created_by = ? OR ? = 'admin')`,
        [revokedAt, linkId, petId, user.id, user.role]
    );
    if (result.changes !== 1) { res.status(404).json({ error: "Share link not found" }); return; }
    await writeAuditLog(user.id, "privacy.share_link_revoked", "pet", petId,
        { shareLinkId: linkId }, req.ip ?? null);
    res.status(204).end();
});

publicShareRouter.get("/:token", async (req: Request, res: Response) => {
    const token = req.params.token;
    if (typeof token !== "string" || !/^[A-Za-z0-9_-]{40,50}$/.test(token)) {
        res.status(404).json({ error: "Shared summary not found" });
        return;
    }
    const link = await db.get<{ id: number; pet_id: number; expires_at: string }>(
        `SELECT id, pet_id, expires_at FROM share_links
         WHERE token_hash = ? AND revoked_at IS NULL AND expires_at > ?`,
        [tokenHash(token), new Date().toISOString()]
    );
    if (!link) { res.status(404).json({ error: "Shared summary not found" }); return; }
    const pet = await db.get<{
        id: number; name: string; species: string; breed: string | null;
        birthDate: string | null; colour: string | null; status: string;
    }>(
        `SELECT id, name, species, breed, birth_date AS birthDate, colour, status
         FROM pets WHERE id = ?`,
        link.pet_id
    );
    if (!pet) { res.status(404).json({ error: "Shared summary not found" }); return; }
    const records = await db.all(
        `SELECT kind, title, performed_on AS performedOn, next_due_on AS nextDueOn,
                completed_at AS completedAt
         FROM health_records WHERE pet_id = ?
         ORDER BY performed_on DESC, id DESC LIMIT 50`,
        link.pet_id
    );
    const weights = await db.all(
        `SELECT measured_on AS measuredOn, weight_grams AS weightGrams
         FROM weights WHERE pet_id = ?
         ORDER BY measured_on DESC LIMIT 10`,
        link.pet_id
    );
    await db.run("UPDATE share_links SET last_used_at = ? WHERE id = ?", [new Date().toISOString(), link.id]);
    await writeAuditLog(null, "privacy.shared_summary_accessed", "pet", pet.id,
        { shareLinkId: link.id }, req.ip ?? null);
    res.setHeader("Cache-Control", "no-store");
    res.json({ pet, records, weights, expiresAt: link.expires_at });
});
