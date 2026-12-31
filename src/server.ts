
























    return path.startsWith("/api/shared/") ? "/api/shared/[redacted]" : path;




















app.use((req: Request, res: Response, next: NextFunction) => {
    if (req.method !== "GET" || req.path === "/api" || req.path.startsWith("/api/")) {
        next();
        return;
    }
    res.sendFile("index.html", { root: "./public" }, (error) => {
        if (error) next(error);
    });
});



































