import { provideHttpClient } from "@angular/common/http";
import { HttpTestingController, provideHttpClientTesting } from "@angular/common/http/testing";
import { TestBed } from "@angular/core/testing";
import { PetShareService } from "./pet-share-service";

describe("PetShareService", () => {
    let service: PetShareService;
    let http: HttpTestingController;

    beforeEach(() => {
        TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
        service = TestBed.inject(PetShareService);
        http = TestBed.inject(HttpTestingController);
    });

    afterEach(() => http.verify());

    it("lists, creates and revokes links using pet-scoped routes", () => {
        service.list(9).subscribe();
        const list = http.expectOne("api/pets/9/share-links");
        expect(list.request.method).toBe("GET");
        list.flush([]);

        service.create(9, 7).subscribe();
        const create = http.expectOne("api/pets/9/share-links");
        expect(create.request.method).toBe("POST");
        expect(create.request.body).toEqual({ expiresInDays: 7 });
        create.flush({
            id: 2, scope: "summary", expiresAt: "2027-01-07T00:00:00.000Z",
            path: "/api/shared/abc", token: "abc"
        });

        service.revoke(9, 2).subscribe();
        const revoke = http.expectOne("api/pets/9/share-links/2");
        expect(revoke.request.method).toBe("DELETE");
        revoke.flush(null);
    });
});
