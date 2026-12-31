import { provideHttpClient } from "@angular/common/http";
import { HttpTestingController, provideHttpClientTesting } from "@angular/common/http/testing";
import { ComponentFixture, TestBed } from "@angular/core/testing";
import { provideRouter } from "@angular/router";
import { DashboardPage } from "./dashboard-page";

describe("DashboardPage", () => {
    let fixture: ComponentFixture<DashboardPage>;
    let http: HttpTestingController;

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [DashboardPage],
            providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
        }).compileComponents();
        http = TestBed.inject(HttpTestingController);
        fixture = TestBed.createComponent(DashboardPage);
        fixture.detectChanges();
        http.expectOne("api/dashboard?days=30").flush({
            asOf: "2026-12-31", days: 30, throughDate: "2027-01-30",
            overdue: [{
                id: 1, petId: 7, petName: "Rex", species: "dog", kind: "vaccination",
                title: "Annual vaccination", performedOn: "2025-12-01", dueOn: "2026-12-01",
                repeatEveryDays: 365
            }],
            dueSoon: [],
            counts: { overdue: 1, dueSoon: 0 }
        });
        fixture.detectChanges();
    });

    afterEach(() => http.verify());

    it("renders overdue care and summary counts", () => {
        expect(fixture.nativeElement.textContent).toContain("Annual vaccination");
        expect(fixture.nativeElement.textContent).toContain("Overdue");
        expect(fixture.nativeElement.textContent).toContain("Rex");
    });

    it("marks a care item complete and reloads the dashboard", () => {
        const button = Array.from(
            fixture.nativeElement.querySelectorAll("button") as NodeListOf<HTMLButtonElement>
        ).find(item => item.textContent?.includes("Mark done"));
        if (!button) throw new Error("Mark done button not found");
        button.click();
        const complete = http.expectOne("api/dashboard/records/1/complete");
        expect(complete.request.method).toBe("POST");
        complete.flush({ completed: true, alreadyCompleted: false, recordId: 1, nextRecordId: 2 });
        const reload = http.expectOne("api/dashboard?days=30");
        expect(reload.request.method).toBe("GET");
        reload.flush({
            asOf: "2026-12-31", days: 30, throughDate: "2027-01-30",
            overdue: [], dueSoon: [], counts: { overdue: 0, dueSoon: 0 }
        });
        fixture.detectChanges();
        expect(fixture.nativeElement.textContent).toContain("Nothing is overdue.");
    });
});
