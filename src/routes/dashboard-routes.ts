import { Router } from "express";
import type { Request, Response } from "express";
import { db } from "../db.ts";
import { requireAuth } from "../auth/middleware.ts";
import { writeAuditLog } from "../security/audit.ts";
import { parseId, parseOptionalInt } from "../query.ts";
import { addCalendarDays, getDashboardWindow } from "../care/dashboard.ts";

export const dashboardRouter = Router();
dashboardRouter.use(requireAuth);

type SessionUser = { id: number; role: "user" | "admin" };

dashboardRouter.get("/", async (req: Request, res: Response) => {
    const daysResult = parseOptionalInt(req.query.days, "days");
    if (!daysResult.ok || (daysResult.value !== undefined &&
        (daysResult.value < 1 || daysResult.value > 90))) {
        res.status(400).json({ error: "days must be an integer from 1 to 90" });
        return;
    }
    const window = getDashboardWindow(
        new Date().toISOString().slice(0, 10),
        daysResult.value ?? 30
    );
    const user = res.locals.user as SessionUser;
    const due = await db.all<{
        id: number;
        petId: number;
        petName: string;
        species: string;
        kind: string;
        title: string;
        performedOn: string;
        dueOn: string;
        repeatEveryDays: number | null;
    }[]>(
        `SELECT record.id, record.pet_id AS petId, pet.name AS petName,
                pet.species, record.kind, record.title,
                record.performed_on AS performedOn, record.next_due_on AS dueOn,
                record.repeat_every_days AS repeatEveryDays
         FROM health_records AS record
         JOIN pets AS pet ON pet.id = record.pet_id
         WHERE record.next_due_on IS NOT NULL
           AND record.completed_at IS NULL
           AND record.next_due_on <= ?
           AND (pet.created_by = ? OR ? = 'admin' OR EXISTS (SELECT 1 FROM pet_household_members m WHERE m.pet_id = pet.id AND m.user_id = ? AND m.revoked_at IS NULL))
         ORDER BY record.next_due_on ASC, pet.name COLLATE NOCASE ASC, record.id ASC`,
        [window.throughDate, user.id, user.role, user.id]
    );
    const overdue = due.filter((item) => item.dueOn < window.today);
    const dueSoon = due.filter((item) => item.dueOn >= window.today);
    res.json({
        asOf: window.today,
        days: window.days,
        throughDate: window.throughDate,
        overdue,
        dueSoon,
        counts: { overdue: overdue.length, dueSoon: dueSoon.length },
    });
});

dashboardRouter.post("/records/:recordId/complete", async (req: Request, res: Response) => {
    const recordId = parseId(req.params.recordId);
    if (recordId === null) { res.status(400).json({ error: "wrong record id" }); return; }
    const user = res.locals.user as SessionUser;
    // Serialize completion and its follow-up insert so retries cannot duplicate a recurrence.
    let transactionOpen = false;

    try {
        await db.exec("BEGIN IMMEDIATE");
        transactionOpen = true;
        const record = await db.get<{
            id: number;
            petId: number;
            kind: string;
            title: string;
            repeatEveryDays: number | null;
            providerId: number | null;
            batchOrDose: string | null;
            costCents: number | null;
            notes: string | null;
            completedAt: string | null;
            nextRecordId: number | null;
        }>(
            `SELECT record.id, record.pet_id AS petId, record.kind, record.title,
                    record.repeat_every_days AS repeatEveryDays,
                    record.provider_id AS providerId, record.batch_or_dose AS batchOrDose,
                    record.cost_cents AS costCents, record.notes,
                    record.completed_at AS completedAt, record.next_record_id AS nextRecordId
             FROM health_records AS record
             JOIN pets AS pet ON pet.id = record.pet_id
             WHERE record.id = ? AND (pet.created_by = ? OR ? = 'admin' OR EXISTS (SELECT 1 FROM pet_household_members m WHERE m.pet_id = pet.id AND m.user_id = ? AND m.role = 'editor' AND m.revoked_at IS NULL))`,
            [recordId, user.id, user.role, user.id]
        );

        if (!record) {
            await db.exec("ROLLBACK");
            transactionOpen = false;
            res.status(404).json({ error: "Health record not found" });
            return;
        }

        if (record.completedAt !== null) {
            await db.exec("COMMIT");
            transactionOpen = false;
            res.json({
                completed: true,
                alreadyCompleted: true,
                recordId,
                nextRecordId: record.nextRecordId,
            });
            return;
        }

        const today = new Date().toISOString().slice(0, 10);
        let nextRecordId: number | null = null;
        if (record.repeatEveryDays !== null) {
            const nextDueOn = addCalendarDays(today, record.repeatEveryDays);
            const next = await db.get<{ id: number }>(
                `INSERT INTO health_records
                 (pet_id, kind, title, performed_on, next_due_on, repeat_every_days,
                  provider_id, batch_or_dose, cost_cents, notes, created_by)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
                [record.petId, record.kind, record.title, today, nextDueOn,
                 record.repeatEveryDays, record.providerId, record.batchOrDose,
                 record.costCents, record.notes, user.id]
            );
            nextRecordId = next!.id;
        }

        const completedAt = new Date().toISOString();
        const updated = await db.run(
            "UPDATE health_records SET completed_at = ?, next_record_id = ? WHERE id = ? AND completed_at IS NULL",
            [completedAt, nextRecordId, recordId]
        );
        if (updated.changes !== 1) {
            throw new Error("Care record completion state changed unexpectedly");
        }
        await writeAuditLog(user.id, "pet.health_record.complete", "health_record", recordId,
            { petId: record.petId, nextRecordId }, req.ip ?? null);
        await db.exec("COMMIT");
        transactionOpen = false;
        res.json({ completed: true, alreadyCompleted: false, recordId, nextRecordId });
    } catch (error) {
        if (transactionOpen) await db.exec("ROLLBACK");
        throw error;
    }
});
