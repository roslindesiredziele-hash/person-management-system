import type { Parsed } from "./query.ts";

type Body = Record<string, unknown>;

function asBody(value: unknown): Body {
    return typeof value === "object" && value !== null && !Array.isArray(value)
        ? (value as Body)
        : {};
}

function isNonBlankString(value: unknown): value is string {
    return typeof value === "string" && value.trim() !== "";
}

export interface PersonInput {
    name: string;
    surname: string;
    age: number;
    pet: string | null;
}

export function parsePersonInput(raw: unknown): Parsed<PersonInput> {
    const { name, surname, age, pet } = asBody(raw);

    if (!isNonBlankString(name)) {
        return { ok: false, error: "wrong name" };
    }
    if (!isNonBlankString(surname)) {
        return { ok: false, error: "wrong surname" };
    }
    if (typeof age !== "number" || !Number.isSafeInteger(age) || age < 0) {
        return { ok: false, error: "wrong age" };
    }
    if (
        pet !== undefined &&
        pet !== null &&
        (typeof pet !== "string" || (pet !== "" && !pet.trim()))
    ) {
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

    if (!isNonBlankString(name)) {
        return { ok: false, error: "wrong name" };
    }
    if (!isNonBlankString(species)) {
        return { ok: false, error: "wrong species" };
    }
    if (breed !== undefined && breed !== null && breed !== "" && !isNonBlankString(breed)) {
        return { ok: false, error: "wrong breed" };
    }
    if (age !== undefined && age !== null && (typeof age !== "number" || !Number.isSafeInteger(age) || age < 0 || age > 100)) {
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
