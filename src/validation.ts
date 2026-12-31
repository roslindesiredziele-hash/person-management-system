import type { Parsed } from "./query.ts";

type Body = Record<string, unknown>;

const PERSON_NAME_MAX = 100;
const PERSON_PET_MAX = 100;
const PET_NAME_MAX = 100;
const PET_SPECIES_MAX = 50;
const PET_BREED_MAX = 100;
const PET_COLOUR_MAX = 100;
const PET_NOTES_MAX = 2000;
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
    contactRole: "owner" | "vet" | "sitter" | "emergency";
    phone: string | null;
    email: string | null;
}

export function parsePersonInput(raw: unknown): Parsed<PersonInput> {
    const { name, surname, age, pet, contactRole, phone, email } = asBody(raw);
    if (!isValidText(name, PERSON_NAME_MAX)) return { ok: false, error: "wrong name" };
    if (!isValidText(surname, PERSON_NAME_MAX)) return { ok: false, error: "wrong surname" };
    if (typeof age !== "number" || !Number.isSafeInteger(age) || age < 0 || age > PERSON_MAX_AGE) {
        return { ok: false, error: "wrong age" };
    }
    if (pet !== undefined && pet !== null && pet !== "" && !isValidText(pet, PERSON_PET_MAX)) {
        return { ok: false, error: "wrong pet" };
    }
    const role = contactRole === undefined ? "owner" : contactRole;
    if (typeof role !== "string" || !["owner", "vet", "sitter", "emergency"].includes(role)) {
        return { ok: false, error: "wrong contactRole" };
    }
    const parsedPhone = optionalText(phone, 32);
    if (parsedPhone === undefined || (parsedPhone !== null && !/^[+0-9() -]+$/.test(parsedPhone))) {
        return { ok: false, error: "wrong phone" };
    }
    const parsedEmail = optionalText(email, 254);
    if (parsedEmail === undefined || (parsedEmail !== null && !/^[^ @]+@[^ @]+[.][^ @]+$/.test(parsedEmail))) {
        return { ok: false, error: "wrong email" };
    }
    return {
        ok: true,
        value: {
            name: name.trim(),
            surname: surname.trim(),
            age,
            pet: typeof pet === "string" && pet !== "" ? pet.trim() : null,
            contactRole: role as "owner" | "vet" | "sitter" | "emergency",
            phone: parsedPhone,
            email: parsedEmail
        }
    };
}

export interface PetInput {
    name: string;
    species: string;
    breed: string | null;
    age: number | null;
    ownerId: number;
    birthDate: string | null;
    birthDateEstimated: boolean;
    sex: "female" | "male" | "unknown" | null;
    neutered: boolean | null;
    microchipNumber: string | null;
    colour: string | null;
    status: "active" | "deceased" | "rehomed";
    notes: string | null;
}

function isIsoDate(value: unknown): value is string {
    if (typeof value !== "string" || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value)) return false;
    const date = new Date(`${value}T00:00:00.000Z`);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function optionalText(value: unknown, maxLength: number): string | null | undefined {
    if (value === undefined || value === null || value === "") return null;
    return isValidText(value, maxLength) ? value.trim() : undefined;
}

export function parsePetInput(raw: unknown, today = new Date().toISOString().slice(0, 10)): Parsed<PetInput> {
    const {
        name, species, breed, age, ownerId, birthDate, birthDateEstimated,
        sex, neutered, microchipNumber, colour, status, notes
    } = asBody(raw);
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
    if (birthDate !== undefined && birthDate !== null && birthDate !== "" &&
        (!isIsoDate(birthDate) || birthDate > today)) {
        return { ok: false, error: "wrong birthDate" };
    }
    if (birthDateEstimated !== undefined && typeof birthDateEstimated !== "boolean") {
        return { ok: false, error: "wrong birthDateEstimated" };
    }
    if (sex !== undefined && sex !== null && !["female", "male", "unknown"].includes(String(sex))) {
        return { ok: false, error: "wrong sex" };
    }
    if (neutered !== undefined && neutered !== null && typeof neutered !== "boolean") {
        return { ok: false, error: "wrong neutered" };
    }
    const chip = optionalText(microchipNumber, 64);
    if (chip === undefined || (chip !== null && !/^[A-Za-z0-9 -]+$/.test(chip))) {
        return { ok: false, error: "wrong microchipNumber" };
    }
    const parsedColour = optionalText(colour, PET_COLOUR_MAX);
    if (parsedColour === undefined) return { ok: false, error: "wrong colour" };
    const parsedNotes = optionalText(notes, PET_NOTES_MAX);
    if (parsedNotes === undefined) return { ok: false, error: "wrong notes" };
    if (status !== undefined && !["active", "deceased", "rehomed"].includes(String(status))) {
        return { ok: false, error: "wrong status" };
    }
    return {
        ok: true,
        value: {
            name: name.trim(),
            species: species.trim(),
            breed: typeof breed === "string" && breed !== "" ? breed.trim() : null,
            age: typeof age === "number" && !birthDate ? age : null,
            ownerId,
            birthDate: typeof birthDate === "string" && birthDate !== "" ? birthDate : null,
            birthDateEstimated: birthDate ? birthDateEstimated === true : false,
            sex: sex === "female" || sex === "male" || sex === "unknown" ? sex : null,
            neutered: typeof neutered === "boolean" ? neutered : null,
            microchipNumber: chip === null ? null : chip.toUpperCase(),
            colour: parsedColour,
            status: status === "deceased" || status === "rehomed" ? status : "active",
            notes: parsedNotes
        }
    };
}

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
