import Database from "better-sqlite3";
import { access, chmod, mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";

const source = process.env.DATABASE_PATH ?? "./data/app.sqlite3";
if (source === ":memory:") throw new Error("Cannot back up an in-memory database.");
const timestamp = new Date().toISOString().replaceAll(":", "-").replaceAll(".", "-");
const destination = resolve(process.argv[2] ?? `./backups/app-${timestamp}.sqlite3`);
const sourcePath = resolve(source);
if (sourcePath === destination) throw new Error("Backup destination must differ from the live database.");

let destinationExists = false;
try {
    await access(destination);
    destinationExists = true;
} catch (error) {
    if (!(error instanceof Error) || !("code" in error) || error.code !== "ENOENT") throw error;
}
if (destinationExists) throw new Error(`Backup destination already exists: ${destination}`);

await mkdir(dirname(destination), { recursive: true });
const database = new Database(sourcePath, { readonly: true, fileMustExist: true });
try {
    await database.backup(destination);
} finally {
    database.close();
}
await chmod(destination, 0o600);
console.log(`SQLite backup created: ${destination}`);
