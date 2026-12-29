import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { isBreachedPassword } from "../auth/breached-password.ts";

describe("breached-password screening", () => {
    afterEach(() => {
        vi.unstubAllEnvs();
        vi.unstubAllGlobals();
    });

    it("uses the five-character k-anonymity prefix and detects a breached suffix", async () => {
        vi.stubEnv("NODE_ENV", "production");
        const password = "a-password-for-a-test";
        const digest = createHash("sha1").update(password).digest("hex").toUpperCase();
        const fetchMock = vi.fn(async () => new Response(`${digest.slice(5)}:12`, { status: 200 }));
        vi.stubGlobal("fetch", fetchMock);

        expect(await isBreachedPassword(password)).toBe(true);
        const [url, options] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
        expect(url).toBe(`https://api.pwnedpasswords.com/range/${digest.slice(0, 5)}`);
        expect(url).not.toContain(password);
        expect((options.headers as Record<string, string>)["Add-Padding"]).toBe("true");
    });

    it("returns false when the suffix is absent", async () => {
        vi.stubEnv("NODE_ENV", "production");
        vi.stubGlobal("fetch", vi.fn(async () => new Response("000000000000000000000000000000000000000:0", { status: 200 })));
        expect(await isBreachedPassword("another-test-password")).toBe(false);
    });

    it("fails closed when the screening provider is unavailable", async () => {
        vi.stubEnv("NODE_ENV", "production");
        vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 503 })));
        await expect(isBreachedPassword("another-test-password")).rejects.toThrow("unavailable");
    });
});
