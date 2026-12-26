import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createDatabase } from "../db.ts";

let database: ReturnType<typeof createDatabase>;

beforeEach(async () => {
    database = createDatabase(":memory:");
    await database.exec("CREATE TABLE sample (id INTEGER PRIMARY KEY, name TEXT NOT NULL, age INTEGER NOT NULL)");
});

afterEach(async () => {
    await database.close();
});

describe("better-sqlite3 database adapter", () => {
    it("supports positional and array parameters for get, all and run", async () => {
        const inserted = await database.run(
            "INSERT INTO sample (name, age) VALUES (?, ?)",
            ["Ada", 36]
        );
        expect(inserted.changes).toBe(1);

        const ada = await database.get<{ id: number; age: number }>(
            "SELECT id, age FROM sample WHERE name = ?",
            "Ada"
        );
        expect(ada).toMatchObject({ id: 1, age: 36 });

        await database.run(
            "INSERT INTO sample (name, age) VALUES (?, ?)",
            ["Grace", 85]
        );
        const rows = await database.all<{ name: string }[]>(
            "SELECT name FROM sample ORDER BY id"
        );
        expect(rows).toEqual([{ name: "Ada" }, { name: "Grace" }]);

        const updated = await database.run(
            "UPDATE sample SET age = ? WHERE id = ?",
            [37, ada!.id]
        );
        expect(updated.changes).toBe(1);

        const afterUpdate = await database.get<{ age: number }>(
            "SELECT age FROM sample WHERE id = ?",
            ada!.id
        );
        expect(afterUpdate?.age).toBe(37);
    });

    it("rejects unsupported parameter values instead of passing them to the native driver", async () => {
        await expect(
            database.get("SELECT ?", { unexpected: "object" })
        ).rejects.toThrow("Unsupported SQLite parameter type");
    });
});
