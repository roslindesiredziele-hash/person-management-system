import request from 'supertest';
import app from '../server.ts';

const PASSWORD = 'correct horse battery';

/** Registers (or logs in) and returns the HttpOnly cookie plus its CSRF header. */
export async function authHeader(
    username = "tester"
): Promise<{ Cookie: string; "X-CSRF-Token": string }> {
    let res = await request(app)
        .post("/api/auth/register")
        .send({ username, password: PASSWORD });

    if (res.status === 409) {
        res = await request(app)
            .post("/api/auth/login")
            .send({ username, password: PASSWORD });
    }

    if (![200, 201].includes(res.status)) {
        throw new Error(`Authentication setup failed: HTTP ${res.status}`);
    }

    const rawCookies = res.headers["set-cookie"];
    const setCookies = rawCookies ? (Array.isArray(rawCookies) ? rawCookies : [rawCookies]) : [];
    if (setCookies.length === 0) throw new Error("Authentication setup did not set session cookies");

    const cookies = setCookies.map((value) => value.split(";", 1)[0]);
    const csrf = cookies.find((value) => value.startsWith("pms_csrf="))?.slice("pms_csrf=".length);
    if (!csrf || !cookies.some((value) => value.startsWith("pms_session="))) {
        throw new Error("Authentication setup returned incomplete session cookies");
    }

    return { Cookie: cookies.join("; "), "X-CSRF-Token": decodeURIComponent(csrf) };
}
