import { provideHttpClient } from "@angular/common/http";
import { HttpTestingController, provideHttpClientTesting } from "@angular/common/http/testing";
import { TestBed } from "@angular/core/testing";
import { DashboardService } from "./dashboard-service";

describe("DashboardService", () => {
    let service: DashboardService;
    let http: HttpTestingController;

    beforeEach(() => {
        TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
        service = TestBed.inject(DashboardService);
        http = TestBed.inject(HttpTestingController);
    });

    afterEach(() => http.verify());

    it("loads the requested dashboard window", () => {
        service.getDashboard(14).subscribe();
        const req = http.expectOne("api/dashboard?days=14");
        expect(req.request.method).toBe("GET");
        req.flush({
            asOf: "2026-12-31", days: 14, throughDate: "2027-01-14",
            overdue: [], dueSoon: [], counts: { overdue: 0, dueSoon: 0 }
        });
    });

    it("posts completion requests to the dashboard endpoint", () => {
        service.completeRecord(12).subscribe();
        const req = http.expectOne("api/dashboard/records/12/complete");
        expect(req.request.method).toBe("POST");
        req.flush({ completed: true, alreadyCompleted: false, recordId: 12, nextRecordId: 13 });
    });
});
