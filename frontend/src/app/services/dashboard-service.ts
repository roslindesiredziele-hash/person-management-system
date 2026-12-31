import { HttpClient } from "@angular/common/http";
import { Injectable, inject } from "@angular/core";
import { Observable } from "rxjs";
import { CareDashboard, CompletionResult } from "../models/care-dashboard";

@Injectable({ providedIn: "root" })
export class DashboardService {
    private readonly http = inject(HttpClient);

    getDashboard(days = 30): Observable<CareDashboard> {
        return this.http.get<CareDashboard>(`api/dashboard?days=${days}`);
    }

    completeRecord(recordId: number): Observable<CompletionResult> {
        return this.http.post<CompletionResult>(`api/dashboard/records/${recordId}/complete`, {});
    }
}
