export interface DashboardWindow {
    today: string;
    throughDate: string;
    days: number;
}

export function isIsoDate(value: string): boolean {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(`${value}T00:00:00.000Z`);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function addCalendarDays(dateOnly: string, days: number): string {
    if (!isIsoDate(dateOnly)) throw new RangeError("dateOnly must be a valid ISO calendar date");
    if (!Number.isSafeInteger(days) || days < 0 || days > 36500) {
        throw new RangeError("days must be an integer from 0 to 36500");
    }
    const date = new Date(`${dateOnly}T00:00:00.000Z`);
    date.setUTCDate(date.getUTCDate() + days);
    return date.toISOString().slice(0, 10);
}

export function getDashboardWindow(today: string, days = 30): DashboardWindow {
    if (!isIsoDate(today)) throw new RangeError("today must be a valid ISO calendar date");
    if (!Number.isSafeInteger(days) || days < 1 || days > 90) {
        throw new RangeError("days must be an integer from 1 to 90");
    }
    return { today, throughDate: addCalendarDays(today, days), days };
}
