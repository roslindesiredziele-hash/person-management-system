import { describe, it, expect } from 'vitest';
import { likePattern, parseId, parsePaging, parseSort } from '../query.ts';
import { parseCredentials, parsePersonInput, parsePetInput } from '../validation.ts';

describe('query helpers', () => {
    it('parses ids', () => {
        expect(parseId('12')).toBe(12);
        expect(parseId('0')).toBeNull();
        expect(parseId('1.5')).toBeNull();
        expect(parseId('abc')).toBeNull();
    });

    it('escapes LIKE wildcards', () => {
        expect(likePattern('50%_off')).toBe('%50\\%\\_off%');
    });

    it('returns null paging when none is requested and validates limits', () => {
        expect(parsePaging({})).toEqual({ ok: true, value: null });
        expect(parsePaging({ page: '2' })).toEqual({ ok: true, value: { page: 2, pageSize: 10 } });
        expect(parsePaging({ page: '0' }).ok).toBe(false);
        expect(parsePaging({ pageSize: '101' }).ok).toBe(false);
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
    it('keeps the original person rules and error messages', () => {
        expect(parsePersonInput({ name: ' ', surname: 'x', age: 1 })).toEqual({ ok: false, error: 'wrong name' });
        expect(parsePersonInput({ name: 'a', surname: '', age: 1 })).toEqual({ ok: false, error: 'wrong surname' });
        expect(parsePersonInput({ name: 'a', surname: 'b', age: -1 })).toEqual({ ok: false, error: 'wrong age' });
        expect(parsePersonInput({ name: 'a', surname: 'b', age: 1, pet: '   ' })).toEqual({ ok: false, error: 'wrong pet' });
        expect(parsePersonInput({ name: 'a', surname: 'b', age: 1 })).toEqual({ ok: true, value: { name: 'a', surname: 'b', age: 1, pet: null } });
    });

    it('validates pets and credentials', () => {
        expect(parsePetInput({ name: 'Rex', species: 'dog', ownerId: 1 }).ok).toBe(true);
        expect(parsePetInput({ name: 'Rex', species: 'dog', ownerId: 0 })).toEqual({ ok: false, error: 'wrong ownerId' });
        expect(parsePetInput({ name: 'Rex', species: 'dog', ownerId: 1, age: 1.5 })).toEqual({ ok: false, error: 'wrong age' });
        expect(parseCredentials({ username: 'ab', password: 'long-enough-1' }).ok).toBe(false);
        expect(parseCredentials({ username: 'valid.name', password: 'long-enough-1' }).ok).toBe(true);
    });
});
