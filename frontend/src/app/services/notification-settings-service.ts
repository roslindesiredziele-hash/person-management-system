import { HttpClient } from "@angular/common/http";
import { Injectable, inject } from "@angular/core";
import { Observable } from "rxjs";
import { NotificationSettings } from "../models/notification-settings";

@Injectable({ providedIn: "root" })
export class NotificationSettingsService {
    private readonly http = inject(HttpClient);

    get(): Observable<NotificationSettings> {
        return this.http.get<NotificationSettings>("api/settings/notifications");
    }

    update(settings: NotificationSettings): Observable<NotificationSettings & { verificationRequired: boolean }> {
        return this.http.put<NotificationSettings & { verificationRequired: boolean }>(
            "api/settings/notifications", settings
        );
    }

    deleteAccount(password: string): Observable<void> {
        return this.http.delete<void>("api/account", { body: { password } });
    }
}
