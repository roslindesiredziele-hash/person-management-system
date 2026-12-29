import { describe, expect, it } from "vitest";
import { escapeCsvCell, escapeHtmlText, toCsv } from "../security/export-safety.ts";

describe("export safety helpers", () => {
    it("escapes HTML text nodes", () => {
        expect(escapeHtmlText(`<script>alert("x")</script> & 'text'`))
            .toBe("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &#39;text&#39;");
    });

    it("quotes CSV values and neutralizes spreadsheet formulas", () => {
        expect(escapeCsvCell("=HYPERLINK(\"https://example.test\")"))
            .toBe("\"'=HYPERLINK(\"\"https://example.test\"\")\"");
        expect(escapeCsvCell("normal, value")).toBe("\"normal, value\"");
        expect(escapeCsvCell('say "hello"')).toBe('"say ""hello"""');
        expect(escapeCsvCell("  @SUM(A1:A2)")).toBe("\"'  @SUM(A1:A2)\"");
    });

    it("serializes CSV rows with CRLF separators", () => {
        expect(toCsv([["name", "value"], ["Ada", "=1+1"]]))
            .toBe('"name","value"\r\n"Ada","\'=1+1"');
    });
});
