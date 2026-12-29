/** Escape text for a quoted HTML text-node context. Never use for HTML attributes or URLs. */
export function escapeHtmlText(value: unknown): string {
    return String(value ?? "").replace(/[&<>"']/g, (character) => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
    })[character]!);
}

/**
 * Quote a CSV cell and neutralize spreadsheet formula prefixes, including
 * prefixes preceded by whitespace/control characters.
 */
export function escapeCsvCell(value: unknown): string {
    let text = String(value ?? "");
    const firstNonWhitespace = text.trimStart()[0];
    if (firstNonWhitespace === "=" || firstNonWhitespace === "+" ||
        firstNonWhitespace === "-" || firstNonWhitespace === "@") {
        text = "'" + text;
    }
    return `"${text.replace(/"/g, '""')}"`;
}

export function toCsv(rows: readonly (readonly unknown[])[]): string {
    return rows.map((row) => row.map(escapeCsvCell).join(",")).join("\r\n");
}
