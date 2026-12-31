import { provideHttpClient } from "@angular/common/http";
import { HttpTestingController, provideHttpClientTesting } from "@angular/common/http/testing";
import { TestBed } from "@angular/core/testing";
import { CalendarFeedService } from "./calendar-feed-service";

describe("CalendarFeedService", () => {
    let service: CalendarFeedService;
    let http: HttpTestingController;

    beforeEach(() => {
        TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
        service = TestBed.inject(CalendarFeedService);
        http = TestBed.inject(HttpTestingController);
    });

    afterEach(() => http.verify());

    it("lists, creates and revokes feeds", () => {
        service.list().subscribe();
        const list = http.expectOne("api/calendar/feeds");
        expect(list.request.method).toBe("GET");
        list.flush([]);

        service.create(30).subscribe();
        const create = http.expectOne("api/calendar/feeds");
        expect(create.request.method).toBe("POST");
        expect(create.request.body).toEqual({ expiresInDays: 30 });
        create.flush({
            id: 4, expiresAt: "2027-01-30T00:00:00.000Z",
            path: "/api/calendar/token.ics", url: "https://app.example.test/api/calendar/token.ics", token: "token"
        });

        service.revoke(4).subscribe();
        const revoke = http.expectOne("api/calendar/feeds/4");
        expect(revoke.request.method).toBe("DELETE");
        revoke.flush(null);
    });
});
