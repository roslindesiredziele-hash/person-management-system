import { afterEach, describe, expect, it, vi } from 'vitest';
import { getAuthRateLimit, isRegistrationEnabled } from '../auth/config.ts';

describe('authentication rate-limit configuration', () => {
    afterEach(() => {
        vi.unstubAllEnvs();
    });

    it('accepts supported integer limits', () => {
        for (const value of ['1', '30', '1000']) {
            vi.stubEnv('AUTH_RATE_LIMIT', value);
            expect(getAuthRateLimit()).toBe(Number(value));
        }
    });

    it('rejects invalid limits instead of silently disabling throttling', () => {
        for (const value of ['NaN', '0', '-1', '1.5', '1001', 'Infinity']) {
            vi.stubEnv('AUTH_RATE_LIMIT', value);
            expect(() => getAuthRateLimit()).toThrow(
                'AUTH_RATE_LIMIT must be an integer between 1 and 1000'
            );
        }
    });
});


describe('public registration policy', () => {
    it('is disabled by default in production', () => {
        expect(isRegistrationEnabled('production', undefined)).toBe(false);
        expect(isRegistrationEnabled('production', 'false')).toBe(false);
    });

    it('requires an explicit true value in production', () => {
        expect(isRegistrationEnabled('production', 'true')).toBe(true);
        expect(isRegistrationEnabled('production', 'TRUE')).toBe(false);
    });

    it('remains enabled by default outside production', () => {
        expect(isRegistrationEnabled('development', undefined)).toBe(true);
        expect(isRegistrationEnabled('test', undefined)).toBe(true);
    });

    it('can be explicitly disabled outside production', () => {
        expect(isRegistrationEnabled('development', 'false')).toBe(false);
    });
});
