import { describe, it, expect } from "vitest";
import { escapeIcsText, foldIcsLine } from "../routes/calendar-routes.ts";

describe("iCalendar text safety", () => {
    it("escapes separators, backslashes and CRLF so user text cannot inject properties", () => {
        const input = ["SUMMARY:Cat, dose; path\\file", "ATTENDEE:evil@example.test"].join(
            String.fromCharCode(13, 10)
        );
        expect(escapeIcsText(input)).toBe(
            "SUMMARY:Cat\\, dose\\; path\\\\file\\nATTENDEE:evil@example.test"
        );
        expect(escapeIcsText("A\\tB")).toBe("A B");
    });

    it("folds long UTF-8 lines to at most 75 octets without splitting code points", () => {
        const input = "SUMMARY:" + "🐈é".repeat(60);
        const folded = foldIcsLine(input);
        const physicalLines = folded.split("\r\n");
        expect(physicalLines.length).toBeGreaterThan(1);
        for (const line of physicalLines) {
            expect(Buffer.byteLength(line, "utf8")).toBeLessThanOrEqual(75);
        }
        expect(physicalLines.slice(1).every(line => line.startsWith(" "))).toBe(true);
        const reconstructed = physicalLines[0] + physicalLines.slice(1).map(line => line.slice(1)).join("");
        expect(reconstructed).toBe(input);
    });
});
