export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

/** Positive integer id from a route parameter, or null. */
export function parseId(value: unknown): number | null {
    if (typeof value !== "string" && typeof value !== "number") {
        return null;
    }
    const id = Number(value);
    return Number.isInteger(id) && id > 0 ? id : null;
}

export function parseOptionalInt(value: unknown, name: string): Parsed<number | undefined> {
    if (value === undefined || value === "") {
        return { ok: true, value: undefined };
    }
    if (typeof value !== "string" || !/^-?\d+$/.test(value)) {
        return { ok: false, error: `wrong ${name}` };
    }
    return { ok: true, value: Number(value) };
}

export function parseOptionalBoolean(value: unknown, name: string): Parsed<boolean | undefined> {
    if (value === undefined || value === "") {
        return { ok: true, value: undefined };
    }
    if (value === "true") {
        return { ok: true, value: true };
    }
    if (value === "false") {
        return { ok: true, value: false };
    }
    return { ok: false, error: `wrong ${name}` };
}

/** LIKE pattern that matches `text` anywhere; use with ESCAPE '\'. */
export function likePattern(text: string): string {
    return `%${text.replace(/[\\%_]/g, (character) => `\\${character}`)}%`;
}

export interface Paging {
    page: number;
    pageSize: number;
}

/** Returns null when the client asked for no pagination (the whole list is returned). */
export function parsePaging(query: Record<string, unknown>): Parsed<Paging | null> {
    if (query.page === undefined && query.pageSize === undefined) {
        return { ok: true, value: null };
    }
    const page = parseOptionalInt(query.page, "page");
    if (!page.ok) {
        return page;
    }
    const pageSize = parseOptionalInt(query.pageSize, "pageSize");
    if (!pageSize.ok) {
        return pageSize;
    }
    const pageNumber = page.value ?? 1;
    const size = pageSize.value ?? 10;
    if (pageNumber < 1) {
        return { ok: false, error: "wrong page" };
    }
    if (size < 1 || size > 100) {
        return { ok: false, error: "wrong pageSize" };
    }
    return { ok: true, value: { page: pageNumber, pageSize: size } };
}

export interface Sorting {
    column: string;
    direction: "ASC" | "DESC";
}

/** `allowed` maps public sort keys to SQL expressions, so user input never reaches SQL. */
export function parseSort(
    query: Record<string, unknown>,
    allowed: Record<string, string>,
    defaultKey: string
): Parsed<Sorting> {
    const key = query.sort === undefined ? defaultKey : query.sort;
    if (typeof key !== "string" || !Object.prototype.hasOwnProperty.call(allowed, key)) {
        return { ok: false, error: "wrong sort" };
    }
    const order = query.order === undefined ? "asc" : query.order;
    if (order !== "asc" && order !== "desc") {
        return { ok: false, error: "wrong order" };
    }
    return { ok: true, value: { column: allowed[key] as string, direction: order === "asc" ? "ASC" : "DESC" } };
}
