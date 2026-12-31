import type { Parsed } from "./query.ts";

type Body = Record<string, unknown>;

const PERSON_NAME_MAX = 100;
const PERSON_PET_MAX = 100;
const PET_NAME_MAX = 100;
const PET_SPECIES_MAX = 50;
const PET_BREED_MAX = 100;
const PERSON_MAX_AGE = 130;
const SEARCH_MAX_LENGTH = 200;

function asBody(value: unknown): Body {
    return typeof value === "object" && value !== null && !Array.isArray(value)
        ? (value as Body)
        : {};
}

/**
 * Rejects control characters and bidi formatting controls that can
 * make displayed text misleading. ZWJ and ZWNJ remain allowed.
 */
function containsDisallowedCharacters(value: string): boolean {
    return /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/u.test(value);
}

/** Checks that UTF-16 contains no unpaired surrogate code units. */
function hasWellFormedUnicode(value: string): boolean {
    for (let i = 0; i < value.length; i++) {
        const code = value.charCodeAt(i);
        if (code >= 0xD800 && code <= 0xDBFF) {
            const next = value.charCodeAt(i + 1);
            if (!(next >= 0xDC00 && next <= 0xDFFF)) return false;
            i++;
        } else if (code >= 0xDC00 && code <= 0xDFFF) {
            return false;
        }
    }
    return true;
}

/** Validates trimmed text using Unicode code points for length. */
function isValidText(value: unknown, maxLength: number): value is string {
    if (typeof value !== "string" ||
        containsDisallowedCharacters(value) ||
        !hasWellFormedUnicode(value)) return false;
    const trimmed = value.trim();
    const length = Array.from(trimmed).length;
    return length > 0 && length <= maxLength;
}

export interface PersonInput {
    name: string;
    surname: string;
    age: number;
    pet: string | null;
}

export function parsePersonInput(raw: unknown): Parsed<PersonInput> {
    const { name, surname, age, pet } = asBody(raw);
    if (!isValidText(name, PERSON_NAME_MAX)) return { ok: false, error: "wrong name" };
    if (!isValidText(surname, PERSON_NAME_MAX)) return { ok: false, error: "wrong surname" };
    if (typeof age !== "number" || !Number.isSafeInteger(age) || age < 0 || age > PERSON_MAX_AGE) {
        return { ok: false, error: "wrong age" };
    }
    if (pet !== undefined && pet !== null && pet !== "" && !isValidText(pet, PERSON_PET_MAX)) {
        return { ok: false, error: "wrong pet" };
    }
    return {
        ok: true,
        value: {
            name: name.trim(),
            surname: surname.trim(),
            age,
            pet: typeof pet === "string" && pet !== "" ? pet.trim() : null
        }
    };
}

export interface PetInput {
    name: string;
    species: string;
    breed: string | null;
    age: number | null;
    ownerId: number;
}

export function parsePetInput(raw: unknown): Parsed<PetInput> {
    const { name, species, breed, age, ownerId } = asBody(raw);
    if (!isValidText(name, PET_NAME_MAX)) return { ok: false, error: "wrong name" };
    if (!isValidText(species, PET_SPECIES_MAX)) return { ok: false, error: "wrong species" };
    if (breed !== undefined && breed !== null && breed !== "" && !isValidText(breed, PET_BREED_MAX)) {
        return { ok: false, error: "wrong breed" };
    }
    if (age !== undefined && age !== null &&
        (typeof age !== "number" || !Number.isSafeInteger(age) || age < 0 || age > 100)) {
        return { ok: false, error: "wrong age" };
    }
    if (typeof ownerId !== "number" || !Number.isSafeInteger(ownerId) || ownerId <= 0) {
        return { ok: false, error: "wrong ownerId" };
    }
    return {
        ok: true,
        value: {
            name: name.trim(),
            species: species.trim(),
            breed: typeof breed === "string" && breed !== "" ? breed.trim() : null,
            age: typeof age === "number" ? age : null,
            ownerId,
        },
    };
}

/** Missing or ordinary whitespace-only search queries become an empty string; control characters are rejected. */
export function parseSearchText(raw: unknown): Parsed<string> {
    if (raw === undefined) return { ok: true, value: "" };
    if (typeof raw !== "string") return { ok: false, error: "wrong search query" };
    if (containsDisallowedCharacters(raw) || !hasWellFormedUnicode(raw)) {
        return { ok: false, error: "wrong search query" };
    }
    const trimmed = raw.trim();
    if (trimmed === "") return { ok: true, value: "" };
    if (!isValidText(trimmed, SEARCH_MAX_LENGTH)) {
        return { ok: false, error: "wrong search query" };
    }
    return { ok: true, value: trimmed };
}

export function parseSpeciesFilter(raw: unknown): Parsed<string> {
    const parsed = parseSearchText(raw);
    if (!parsed.ok) return parsed;
    if (Array.from(parsed.value).length > PET_SPECIES_MAX) {
        return { ok: false, error: "wrong species" };
    }
    return parsed;
}

export interface Credentials {
    username: string;
    password: string;
}

export function parseCredentials(raw: unknown): Parsed<Credentials> {
    const { username, password } = asBody(raw);
    if (typeof username !== "string" || !/^[A-Za-z0-9_.-]{3,32}$/.test(username)) {
        return { ok: false, error: "username must be 3-32 characters: letters, digits, dot, dash or underscore" };
    }
    if (typeof password !== "string" || password.length < 8 || password.length > 128) {
        return { ok: false, error: "password must be 8-128 characters" };
    }
    return { ok: true, value: { username, password } };
}
