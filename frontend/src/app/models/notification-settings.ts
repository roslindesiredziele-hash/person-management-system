export interface NotificationSettings {
    email: string | null;
    emailVerifiedAt: string | null;
    daysBefore: number[];
    timezone: string;
    enabled: boolean;
    updatedAt?: string;
}
