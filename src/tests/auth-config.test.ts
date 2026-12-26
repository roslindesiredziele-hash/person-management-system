import { afterEach, describe, expect, it, vi } from 'vitest';
import { getAuthRateLimit } from '../auth/config.ts';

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
