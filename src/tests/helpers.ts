import request from 'supertest';
import app from '../server.ts';

const PASSWORD = 'correct horse battery';

/** Registers (or logs in) a test user and returns the Authorization header for write requests. */
export async function authHeader(
    username = "tester"
): Promise<{ Authorization: string }> {
    let res = await request(app)
        .post("/api/auth/register")
        .send({
            username,
            password: PASSWORD
        });

    if (res.status === 409) {
        res = await request(app)
            .post("/api/auth/login")
            .send({
                username,
                password: PASSWORD
            });
    }

    if (
        ![200, 201].includes(res.status) ||
        typeof res.body.token !== "string"
    ) {
        throw new Error(
            `Authentication setup failed: HTTP ${res.status}`
        );
    }

    return {
        Authorization: `Bearer ${res.body.token}`
    };
}
