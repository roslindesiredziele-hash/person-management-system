import { DatePipe } from "@angular/common";
import { HttpErrorResponse } from "@angular/common/http";
import { Component, inject, signal } from "@angular/core";
import { FormsModule } from "@angular/forms";
import { Router } from "@angular/router";
import { AuthService } from "../services/auth-service";
import { CalendarFeed, CreatedCalendarFeed } from "../models/calendar-feed";
import { CalendarFeedService } from "../services/calendar-feed-service";
import { NotificationSettingsService } from "../services/notification-settings-service";

@Component({
    selector: "app-privacy-settings-page",
    standalone: true,
    imports: [FormsModule, DatePipe],
    templateUrl: "./privacy-settings-page.html",
    styleUrl: "./privacy-settings-page.css",
})
export class PrivacySettingsPage {
    private readonly service = inject(NotificationSettingsService);
    private readonly auth = inject(AuthService);
    private readonly calendarApi = inject(CalendarFeedService);
    private readonly router = inject(Router);

    protected readonly loading = signal(true);
    protected readonly busy = signal(false);
    protected readonly errorMessage = signal("");
    protected readonly successMessage = signal("");
    protected readonly emailVerifiedAt = signal<string | null>(null);
    protected readonly calendarFeeds = signal<CalendarFeed[]>([]);
    protected readonly newCalendarFeed = signal<CreatedCalendarFeed | null>(null);
    protected readonly calendarBusy = signal(false);
    protected calendarExpiryDays = 30;
    protected email = "";
    protected daysBeforeText = "7,1";
    protected timezone = "UTC";
    protected enabled = false;
    protected deletePassword = "";
    protected confirmDeletion = false;

    constructor() {
        this.service.get().subscribe({
            next: settings => {
                this.email = settings.email ?? "";
                this.daysBeforeText = settings.daysBefore.join(",");
                this.timezone = settings.timezone;
                this.enabled = settings.enabled;
                this.emailVerifiedAt.set(settings.emailVerifiedAt);
                this.loading.set(false);
            },
            error: failure => {
                this.loading.set(false);
                this.fail("load notification settings", failure);
            },
        });
        this.calendarApi.list().subscribe({
            next: feeds => this.calendarFeeds.set(feeds),
            error: failure => this.fail("load calendar feeds", failure),
        });
    }

    protected createCalendarFeed(): void {
        this.calendarBusy.set(true);
        this.clearMessages();
        this.calendarApi.create(this.calendarExpiryDays).subscribe({
            next: feed => {
                this.newCalendarFeed.set(feed);
                this.calendarFeeds.update(items => [{
                    id: feed.id, expiresAt: feed.expiresAt, revokedAt: null,
                    lastUsedAt: null, createdAt: new Date().toISOString()
                }, ...items]);
                this.calendarBusy.set(false);
                this.successMessage.set("Calendar feed created. Copy the private URL now; its token is shown only once.");
            },
            error: failure => this.fail("create calendar feed", failure),
        });
    }

    protected calendarFeedStatus(feed: CalendarFeed): string {
        if (feed.revokedAt) return "Revoked";
        return Date.parse(feed.expiresAt) <= Date.now() ? "Expired" : "Active";
    }

    protected revokeCalendarFeed(feed: CalendarFeed): void {
        this.calendarBusy.set(true);
        this.calendarApi.revoke(feed.id).subscribe({
            next: () => {
                this.calendarFeeds.update(items => items.map(item =>
                    item.id === feed.id ? { ...item, revokedAt: new Date().toISOString() } : item
                ));
                this.calendarBusy.set(false);
                this.successMessage.set("Calendar feed revoked.");
            },
            error: failure => this.fail("revoke calendar feed", failure),
        });
    }

    protected saveSettings(): void {
        const daysBefore = this.daysBeforeText.split(",").map(value => Number(value.trim()));
        if (!this.email.trim() || !this.timezone.trim() ||
            daysBefore.length < 1 || daysBefore.length > 5 ||
            daysBefore.some(value => !Number.isSafeInteger(value) || value < 1 || value > 90) ||
            new Set(daysBefore).size !== daysBefore.length) {
            this.errorMessage.set("Enter a valid email, IANA timezone and 1–5 unique reminder days (1–90).");
            return;
        }
        this.busy.set(true);
        this.clearMessages();
        this.service.update({
            email: this.email,
            emailVerifiedAt: this.emailVerifiedAt(),
            daysBefore,
            timezone: this.timezone,
            enabled: this.enabled,
        }).subscribe({
            next: result => {
                this.emailVerifiedAt.set(result.emailVerifiedAt);
                this.busy.set(false);
                this.successMessage.set(result.verificationRequired
                    ? "Check your email and confirm the new address before reminders can be sent."
                    : "Notification settings saved.");
            },
            error: failure => this.fail("save notification settings", failure),
        });
    }

    protected deleteAccount(): void {
        if (!this.confirmDeletion || !this.deletePassword) {
            this.errorMessage.set("Confirm the deletion and enter your current password.");
            return;
        }
        this.busy.set(true);
        this.clearMessages();
        this.service.deleteAccount(this.deletePassword).subscribe({
            next: () => {
                this.auth.clearLocalSession();
                void this.router.navigate(["/login"]);
            },
            error: failure => this.fail("delete account", failure),
        });
    }

    private clearMessages(): void {
        this.errorMessage.set("");
        this.successMessage.set("");
    }

    private fail(action: string, failure: HttpErrorResponse): void {
        this.busy.set(false);
        this.calendarBusy.set(false);
        this.errorMessage.set(failure.error?.error
            ? `Unable to ${action}: ${failure.error.error}.`
            : `Unable to ${action}. Please try again.`);
    }
}
