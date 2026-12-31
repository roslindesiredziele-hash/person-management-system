export interface CalendarFeed {
    id: number;
    expiresAt: string;
    revokedAt: string | null;
    lastUsedAt: string | null;
    createdAt: string;
}

export interface CreatedCalendarFeed {
    id: number;
    expiresAt: string;
    path: string;
    url: string;
    token: string;
}
