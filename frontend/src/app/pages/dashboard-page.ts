import { HttpErrorResponse } from "@angular/common/http";
import { Component, inject, signal } from "@angular/core";
import { FormsModule } from "@angular/forms";
import { RouterLink } from "@angular/router";
import { CareDashboard, DashboardItem } from "../models/care-dashboard";
import { DashboardService } from "../services/dashboard-service";

@Component({
    selector: "app-dashboard-page",
    standalone: true,
    imports: [FormsModule, RouterLink],
    templateUrl: "./dashboard-page.html",
    styleUrl: "./dashboard-page.css",
})
export class DashboardPage {
    private readonly service = inject(DashboardService);
    protected readonly dashboard = signal<CareDashboard | null>(null);
    protected readonly days = signal(30);
    protected readonly loading = signal(false);
    protected readonly completingId = signal<number | null>(null);
    protected readonly errorMessage = signal("");

    constructor() {
        this.load();
    }

    protected setDays(value: string): void {
        const parsed = Number(value);
        if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > 90) return;
        this.days.set(parsed);
        this.load();
    }

    protected complete(item: DashboardItem): void {
        this.completingId.set(item.id);
        this.errorMessage.set("");
        this.service.completeRecord(item.id).subscribe({
            next: () => {
                this.completingId.set(null);
                this.load();
            },
            error: failure => {
                this.completingId.set(null);
                this.fail("complete this care item", failure);
            },
        });
    }

    protected formatDue(item: DashboardItem): string {
        return item.dueOn;
    }

    private load(): void {
        this.loading.set(true);
        this.service.getDashboard(this.days()).subscribe({
            next: value => {
                this.dashboard.set(value);
                this.loading.set(false);
            },
            error: failure => {
                this.loading.set(false);
                this.fail("load the care dashboard", failure);
            },
        });
    }

    private fail(action: string, failure: HttpErrorResponse): void {
        const detail = failure.error?.error;
        this.errorMessage.set(detail ? `Unable to ${action}: ${detail}.` : `Unable to ${action}. Please try again.`);
    }
}
