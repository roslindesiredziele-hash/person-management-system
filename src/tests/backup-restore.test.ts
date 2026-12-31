import Database from "better-sqlite3";
import { afterEach, describe, it, expect } from "vitest";
import { mkdtempSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

describe("SQLite backup and restore scripts", () => {
    let directory = "";

    afterEach(() => {
        if (directory) rmSync(directory, { recursive: true, force: true });
        directory = "";
    });

    it("creates an online backup, checks integrity and restores to a new file", () => {
        directory = mkdtempSync(join(tmpdir(), "pms-backup-test-"));
        const source = join(directory, "source.sqlite3");
        const backup = join(directory, "backup.sqlite3");
        const restored = join(directory, "restored.sqlite3");
        const database = new Database(source);
        database.exec("CREATE TABLE sample (id INTEGER PRIMARY KEY, value TEXT); INSERT INTO sample(value) VALUES ('preserved')");
        database.close();

        const backupRun = spawnSync(process.execPath, ["scripts/backup-db.mjs", backup], {
            cwd: process.cwd(),
            env: { ...process.env, DATABASE_PATH: source },
            encoding: "utf8",
        });
        expect(backupRun.status).toBe(0);
        expect(existsSync(backup)).toBe(true);

        const backupDb = new Database(backup, { readonly: true, fileMustExist: true });
        expect(backupDb.pragma("integrity_check", { simple: true })).toBe("ok");
        expect(backupDb.prepare("SELECT value FROM sample WHERE id = 1").get()).toEqual({ value: "preserved" });
        backupDb.close();

        const restoreRun = spawnSync(process.execPath, ["scripts/restore-db.mjs", backup, restored], {
            cwd: process.cwd(),
            encoding: "utf8",
        });
        expect(restoreRun.status).toBe(0);
        const restoredDb = new Database(restored, { readonly: true, fileMustExist: true });
        expect(restoredDb.pragma("integrity_check", { simple: true })).toBe("ok");
        expect(restoredDb.prepare("SELECT value FROM sample WHERE id = 1").get()).toEqual({ value: "preserved" });
        restoredDb.close();
    });

    it("refuses to overwrite an existing backup or restore destination", () => {
        directory = mkdtempSync(join(tmpdir(), "pms-backup-guard-"));
        const source = join(directory, "source.sqlite3");
        const backup = join(directory, "backup.sqlite3");
        const destination = join(directory, "destination.sqlite3");
        const database = new Database(source);
        database.exec("CREATE TABLE sample (id INTEGER PRIMARY KEY);");
        database.close();

        const first = spawnSync(process.execPath, ["scripts/backup-db.mjs", backup], {
            cwd: process.cwd(), env: { ...process.env, DATABASE_PATH: source }, encoding: "utf8"
        });
        expect(first.status).toBe(0);
        const second = spawnSync(process.execPath, ["scripts/backup-db.mjs", backup], {
            cwd: process.cwd(), env: { ...process.env, DATABASE_PATH: source }, encoding: "utf8"
        });
        expect(second.status).not.toBe(0);

        const restore = spawnSync(process.execPath, ["scripts/restore-db.mjs", backup, destination], {
            cwd: process.cwd(), encoding: "utf8"
        });
        expect(restore.status).toBe(0);
        const overwrite = spawnSync(process.execPath, ["scripts/restore-db.mjs", backup, destination], {
            cwd: process.cwd(), encoding: "utf8"
        });
        expect(overwrite.status).not.toBe(0);
    });
});
