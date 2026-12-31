import express from "express";
import morgan from "morgan";
import type { Express, NextFunction, Request, Response } from "express";
import { authRouter } from "./routes/auth-routes.ts";
import { personRouterDb } from "./routes/person-routes.ts";
import { petRouter } from "./routes/pet-routes.ts";
import { petCareRouter } from "./routes/pet-care-routes.ts";
import { dashboardRouter } from "./routes/dashboard-routes.ts";
import { accountRouter } from "./routes/account-routes.ts";
import { shareRouter, publicShareRouter } from "./routes/share-routes.ts";
import { notificationRouter, notificationPublicRouter } from "./routes/notification-routes.ts";
import { startNotificationWorker } from "./notifications/worker.ts";
import { securityHeaders } from "./security/headers.ts";

const app: Express = express();
const port: number = Number(process.env.PORT ?? 2001);
const host = process.env.HOST ?? (process.env.NODE_ENV === "production" ? "0.0.0.0" : "127.0.0.1");

app.disable('x-powered-by');
app.use(securityHeaders);
app.use(express.json({ limit: "16kb" }));
app.use(express.urlencoded({ extended: false, limit: "1kb" }));

morgan.token("path", (req) => {
    const path = (req.url ?? "").split("?", 1)[0] || "/";
    return path.replace(/^\\/api\\/shared\\/[^/]+$/, "/api/shared/[redacted]");
});
app.use(morgan(":method :path :status :response-time ms - :res[content-length]"));
app.use(express.static("./public", { dotfiles: "deny" }));

app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ status: 'ok' });
});

app.use('/api/auth', authRouter);
app.use('/api/account', accountRouter);
app.use('/api/settings/notifications', notificationRouter);
app.use('/api/notifications', notificationPublicRouter);
app.use('/api/pets', shareRouter);
app.use('/api/shared', publicShareRouter);
app.use('/api/persons', personRouterDb);
app.use('/api/pets', petCareRouter);
app.use('/api/pets', petRouter);
app.use('/api/dashboard', dashboardRouter);

// Serve the Angular application for client-side routes in the container deployment.
app.get(/^(?!\\/api(?:\\/|$)).*/, (_req: Request, res: Response, next: NextFunction) => {
    res.sendFile("index.html", { root: "./public" }, (error) => {
        if (error) next(error);
    });
});

// Keep unknown API routes in the same JSON response format as the API.
app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'Not found' });
});

// Malformed JSON bodies and unexpected failures get a JSON error instead of an HTML stack trace.
app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const status = (error as { status?: number }).status;
    if (status === 400) {
        res.status(400).json({ error: 'invalid request body' });
        return;
    }
    if (status === 413) {
        res.status(413).json({ error: 'request body too large' });
        return;
    }
    console.error(error);
    res.status(500).json({ error: 'Internal server error' });
});

export default app;

if (process.env.NODE_ENV !== 'test') {
    app.listen(port, host, () => {
        console.log(
            `My Server is running at http://${host}:${port}`
        );
        startNotificationWorker();
    });
}
