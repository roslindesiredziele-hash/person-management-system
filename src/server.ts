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
import { securityHeaders } from "./security/headers.ts";
import { startNotificationWorker } from "./notifications/worker.ts";
import { calendarRouter, publicCalendarRouter } from "./routes/calendar-routes.ts";
import { householdRouter } from "./routes/household-routes.ts";

const app: Express = express();
const port: number = Number(process.env.PORT ?? 2001);
const host = process.env.HOST ?? (process.env.NODE_ENV === "production" ? "0.0.0.0" : "127.0.0.1");

app.disable("x-powered-by");
app.use(securityHeaders);
app.use(express.json({ limit: "16kb" }));
app.use(express.urlencoded({ extended: false, limit: "1kb" }));

morgan.token("path", (req) => {
    const originalUrl = (req as unknown as { originalUrl?: string }).originalUrl ?? req.url ?? "";
    const path = originalUrl.split("?", 1)[0] || "/";
    if (path.startsWith("/api/shared/")) return "/api/shared/[redacted]";
    if (path.startsWith("/api/calendar/") && path.endsWith(".ics")) return "/api/calendar/[redacted].ics";
    return path;
});
app.use(morgan(":method :path :status :response-time ms - :res[content-length]"));
app.use(express.static("./public", { dotfiles: "deny" }));

app.get("/api/health", (_req: Request, res: Response) => {
    res.json({ status: "ok" });
});

app.use("/api/auth", authRouter);
app.use("/api/account", accountRouter);
app.use("/api/settings/notifications", notificationRouter);
app.use("/api/notifications", notificationPublicRouter);
app.use("/api/calendar/feeds", calendarRouter);
app.use("/api/calendar", publicCalendarRouter);
app.use("/api/pets", shareRouter);
app.use("/api/shared", publicShareRouter);
app.use("/api/persons", personRouterDb);
app.use("/api/pets", householdRouter);
app.use("/api/pets", petCareRouter);
app.use("/api/pets", petRouter);
app.use("/api/dashboard", dashboardRouter);

// Serve Angular client-side routes while keeping unknown API routes as JSON 404s.
app.use((req: Request, res: Response, next: NextFunction) => {
    const hasDotfileSegment = req.path.split("/").some((segment) => segment.startsWith("."));
    if (req.method !== "GET" || req.path === "/api" || req.path.startsWith("/api/") || hasDotfileSegment) {
        next();
        return;
    }
    res.sendFile("index.html", { root: "./public" }, (error) => {
        if (error) next(error);
    });
});

app.use("/api", (_req: Request, res: Response) => {
    res.status(404).json({ error: "Not found" });
});

// Malformed JSON bodies and unexpected failures get a JSON error instead of an HTML stack trace.
app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const status = (error as { status?: number }).status;
    if (status === 400) {
        res.status(400).json({ error: "invalid request body" });
        return;
    }
    if (status === 413) {
        res.status(413).json({ error: "request body too large" });
        return;
    }
    console.error(error);
    res.status(500).json({ error: "Internal server error" });
});

export default app;

if (process.env.NODE_ENV !== "test") {
    app.listen(port, host, () => {
        console.log(`My Server is running at http://${host}:${port}`);
        startNotificationWorker();
    });
}
