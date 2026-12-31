import { describe, it, expect } from "vitest";
import { addCalendarDays, getDashboardWindow, isIsoDate } from "../care/dashboard.ts";

describe("care dashboard date helpers", () => {
    it("validates real calendar dates", () => {
        expect(isIsoDate("2024-02-29")).toBe(true);
        expect(isIsoDate("2025-02-29")).toBe(false);
        expect(isIsoDate("2026-13-01")).toBe(false);
        expect(isIsoDate("2026-1-01")).toBe(false);
    });

    it("adds calendar days across month ends and leap days", () => {
        expect(addCalendarDays("2024-02-28", 1)).toBe("2024-02-29");
        expect(addCalendarDays("2024-02-28", 2)).toBe("2024-03-01");
        expect(addCalendarDays("2026-12-31", 1)).toBe("2027-01-01");
    });

    it("creates an inclusive dashboard window with bounded days", () => {
        expect(getDashboardWindow("2024-02-29", 30)).toEqual({
            today: "2024-02-29", throughDate: "2024-03-30", days: 30
        });
        expect(() => getDashboardWindow("2026-01-01", 0)).toThrow(RangeError);
        expect(() => getDashboardWindow("2026-01-01", 91)).toThrow(RangeError);
        expect(() => getDashboardWindow("2026-02-30", 30)).toThrow(RangeError);
    });
});
