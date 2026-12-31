import Database from "better-sqlite3";
import { chmod, copyFile, mkdir } from "node:fs/promises";
import { constants } from "node:fs";
import { dirname, resolve } from "node:path";

const source = process.argv[2];
const destination = process.argv[3];
if (!source || !destination) {
    throw new Error("Usage: node scripts/restore-db.mjs <backup.sqlite3> <new-database.sqlite3>");
}
const sourcePath = resolve(source);
const destinationPath = resolve(destination);
if (sourcePath === destinationPath) throw new Error("Restore source and destination must differ.");

const backup = new Database(sourcePath, { readonly: true, fileMustExist: true });
let integrity: unknown;
try {
    integrity = backup.pragma("integrity_check", { simple: true });
} finally {
    backup.close();
}
if (integrity !== "ok") throw new Error(`Backup integrity check failed: ${String(integrity)}`);

await mkdir(dirname(destinationPath), { recursive: true });
await copyFile(sourcePath, destinationPath, constants.COPYFILE_EXCL);
await chmod(destinationPath, 0o600);
console.log(`Backup restored to a new database file: ${destinationPath}`);
console.log("Point DATABASE_PATH at this file and start the application to complete the restore rehearsal.");
