import { describe, it, expect } from 'vitest';
import { likePattern, parseId, parseOptionalInt, parsePaging, parseSort } from '../query.ts';
import { parseCredentials, parsePersonInput, parsePetInput } from '../validation.ts';

describe('query helpers', () => {
    it('accepts only positive safe integer ids', () => {
        expect(parseId('12')).toBe(12);
        for (const value of ['0', '1.5', 'abc', '1e2', '9007199254740993', '-1']) expect(parseId(value)).toBeNull();
    });
    it('rejects unsafe numeric query values', () => {
        expect(parseOptionalInt('9007199254740993', 'minAge')).toEqual({ ok: false, error: 'wrong minAge' });
        expect(parseOptionalInt('12', 'minAge')).toEqual({ ok: true, value: 12 });
    });
    it('escapes LIKE wildcards', () => {
        expect(likePattern('50%_off')).toBe('%50\\%\\_off%');
    });
    it('validates paging and offset bounds', () => {
        expect(parsePaging({})).toEqual({ ok: true, value: null });
        expect(parsePaging({ page: '2' })).toEqual({ ok: true, value: { page: 2, pageSize: 10 } });
        expect(parsePaging({ page: '0' }).ok).toBe(false);
        expect(parsePaging({ pageSize: '101' }).ok).toBe(false);
        expect(parsePaging({ page: '9007199254740993' }).ok).toBe(false);
        expect(parsePaging({ page: '9007199254740991', pageSize: '100' }).ok).toBe(false);
    });
    it('only accepts whitelisted sort keys', () => {
        const allowed = { age: 'people.age' };
        expect(parseSort({ sort: 'age', order: 'desc' }, allowed, 'age')).toEqual({ ok: true, value: { column: 'people.age', direction: 'DESC' } });
        expect(parseSort({ sort: 'age; DROP TABLE people' }, allowed, 'age').ok).toBe(false);
        expect(parseSort({ sort: 'constructor' }, allowed, 'age').ok).toBe(false);
        expect(parseSort({ order: 'sideways' }, allowed, 'age').ok).toBe(false);
    });
});

describe('validation', () => {
    it('preserves person validation rules and normalizes accepted text', () => {
        expect(parsePersonInput({ name: ' ', surname: 'x', age: 1 })).toEqual({ ok: false, error: 'wrong name' });
        expect(parsePersonInput({ name: 'a', surname: '', age: 1 })).toEqual({ ok: false, error: 'wrong surname' });
        expect(parsePersonInput({ name: 'a', surname: 'b', age: -1 })).toEqual({ ok: false, error: 'wrong age' });
        expect(parsePersonInput({ name: 'a', surname: 'b', age: 1.5 })).toEqual({ ok: false, error: 'wrong age' });
        expect(parsePersonInput({ name: 'a', surname: 'b', age: Number.MAX_SAFE_INTEGER + 1 })).toEqual({ ok: false, error: 'wrong age' });
        expect(parsePersonInput({ name: 'a', surname: 'b', age: 1, pet: '   ' })).toEqual({ ok: false, error: 'wrong pet' });
        expect(parsePersonInput({ name: 'a', surname: 'b', age: 1, pet: false })).toEqual({ ok: false, error: 'wrong pet' });
        expect(parsePersonInput({ name: ' Ada ', surname: ' Lovelace ', age: 36, pet: ' cat ' })).toEqual({
            ok: true,
            value: { name: 'Ada', surname: 'Lovelace', age: 36, pet: 'cat' }
        });
        expect(parsePersonInput({ name: 'a', surname: 'b', age: 1 })).toEqual({ ok: true, value: { name: 'a', surname: 'b', age: 1, pet: null } });
    });

    it('validates pets, normalizes their text and validates credentials', () => {
        expect(parsePetInput({ name: ' Rex ', species: ' dog ', breed: ' Labrador ', ownerId: 1 })).toEqual({
            ok: true,
            value: { name: 'Rex', species: 'dog', breed: 'Labrador', age: null, ownerId: 1 }
        });
        expect(parsePetInput({ name: 'Rex', species: 'dog', ownerId: 1 }).ok).toBe(true);
        expect(parsePetInput({ name: 'Rex', species: 'dog', ownerId: 0 })).toEqual({ ok: false, error: 'wrong ownerId' });
        expect(parsePetInput({ name: 'Rex', species: 'dog', ownerId: Number.MAX_SAFE_INTEGER + 1 })).toEqual({ ok: false, error: 'wrong ownerId' });
        expect(parsePetInput({ name: 'Rex', species: 'dog', ownerId: 1, age: 1.5 })).toEqual({ ok: false, error: 'wrong age' });
        expect(parseCredentials({ username: 'ab', password: 'long-enough-1' }).ok).toBe(false);
        expect(parseCredentials({ username: 'valid.name', password: 'long-enough-1' }).ok).toBe(true);
    });
});
