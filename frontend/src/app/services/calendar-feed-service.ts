import { HttpClient } from "@angular/common/http";
import { Injectable, inject } from "@angular/core";
import { Observable } from "rxjs";
import { CalendarFeed, CreatedCalendarFeed } from "../models/calendar-feed";

@Injectable({ providedIn: "root" })
export class CalendarFeedService {
    private readonly http = inject(HttpClient);

    list(): Observable<CalendarFeed[]> {
        return this.http.get<CalendarFeed[]>("api/calendar/feeds");
    }

    create(expiresInDays: number): Observable<CreatedCalendarFeed> {
        return this.http.post<CreatedCalendarFeed>("api/calendar/feeds", { expiresInDays });
    }

    revoke(id: number): Observable<void> {
        return this.http.delete<void>(`api/calendar/feeds/${id}`);
    }
}
