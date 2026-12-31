import type { Parsed } from "./query.ts";

const RECORD_KINDS = [
    "vaccination", "deworming", "flea_tick", "medication",
    "vet_visit", "surgery", "test", "other"
] as const;
export type HealthRecordKind = typeof RECORD_KINDS[number];

export interface HealthRecordInput {
    kind: HealthRecordKind;
    title: string;
    performedOn: string;
    nextDueOn: string | null;
    repeatEveryDays: number | null;
    providerId: number | null;
    batchOrDose: string | null;
    costCents: number | null;
    notes: string | null;
}

export interface WeightInput {
    measuredOn: string;
    weightGrams: number;
}

function body(raw: unknown): Record<string, unknown> {
    return typeof raw === "object" && raw !== null && !Array.isArray(raw)
        ? raw as Record<string, unknown>
        : {};
}

function text(value: unknown, max: number, optional = false): string | null | undefined {
    if (value === undefined || value === null || value === "") return optional ? null : undefined;
    if (typeof value !== "string") return undefined;
    const trimmed = value.trim();
    if (!trimmed || Array.from(trimmed).length > max ||
        /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/u.test(trimmed)) {
        return undefined;
    }
    for (let i = 0; i < trimmed.length; i++) {
        const c = trimmed.charCodeAt(i);
        if (c >= 0xD800 && c <= 0xDBFF) {
            const n = trimmed.charCodeAt(++i);
            if (!(n >= 0xDC00 && n <= 0xDFFF)) return undefined;
        } else if (c >= 0xDC00 && c <= 0xDFFF) return undefined;
    }
    return trimmed;
}

function isoDate(value: unknown): value is string {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(`${value}T00:00:00.000Z`);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function optionalInteger(value: unknown, min: number, max: number): number | null | undefined {
    if (value === undefined || value === null || value === "") return null;
    return typeof value === "number" && Number.isSafeInteger(value) && value >= min && value <= max
        ? value : undefined;
}

export function parseHealthRecordInput(raw: unknown, today = new Date().toISOString().slice(0, 10)): Parsed<HealthRecordInput> {
    const value = body(raw);
    const kind = value.kind;
    const title = text(value.title, 120);
    const performedOn = value.performedOn;
    const nextDueOn = value.nextDueOn;
    const repeatEveryDays = optionalInteger(value.repeatEveryDays, 1, 36500);
    const providerId = optionalInteger(value.providerId, 1, Number.MAX_SAFE_INTEGER);
    const batchOrDose = text(value.batchOrDose, 120, true);
    const costCents = optionalInteger(value.costCents, 0, 1_000_000_000);
    const notes = text(value.notes, 2000, true);

    if (typeof kind !== "string" || !(RECORD_KINDS as readonly string[]).includes(kind)) {
        return { ok: false, error: "wrong record kind" };
    }
    if (title === undefined) return { ok: false, error: "wrong title" };
    if (!isoDate(performedOn) || performedOn > today) return { ok: false, error: "wrong performedOn" };
    if (nextDueOn !== undefined && nextDueOn !== null && nextDueOn !== "" &&
        (!isoDate(nextDueOn) || nextDueOn < performedOn)) {
        return { ok: false, error: "wrong nextDueOn" };
    }
    if (repeatEveryDays === undefined) return { ok: false, error: "wrong repeatEveryDays" };
    if (providerId === undefined) return { ok: false, error: "wrong providerId" };
    if (batchOrDose === undefined) return { ok: false, error: "wrong batchOrDose" };
    if (costCents === undefined) return { ok: false, error: "wrong costCents" };
    if (notes === undefined) return { ok: false, error: "wrong notes" };

    return {
        ok: true,
        value: {
            kind: kind as HealthRecordKind,
            title,
            performedOn,
            nextDueOn: nextDueOn === "" || nextDueOn === undefined || nextDueOn === null ? null : nextDueOn as string,
            repeatEveryDays,
            providerId,
            batchOrDose,
            costCents,
            notes
        }
    };
}

export function parseWeightInput(raw: unknown, today = new Date().toISOString().slice(0, 10)): Parsed<WeightInput> {
    const value = body(raw);
    if (!isoDate(value.measuredOn) || value.measuredOn > today) {
        return { ok: false, error: "wrong measuredOn" };
    }
    if (typeof value.weightGrams !== "number" || !Number.isSafeInteger(value.weightGrams) ||
        value.weightGrams < 1 || value.weightGrams > 1_000_000_000) {
        return { ok: false, error: "wrong weightGrams" };
    }
    return { ok: true, value: { measuredOn: value.measuredOn, weightGrams: value.weightGrams } };
}
