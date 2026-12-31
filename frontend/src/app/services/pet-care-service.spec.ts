import { provideHttpClient } from "@angular/common/http";
import { HttpTestingController, provideHttpClientTesting } from "@angular/common/http/testing";
import { TestBed } from "@angular/core/testing";
import { PetCareService } from "./pet-care-service";

describe("PetCareService", () => {
    let service: PetCareService;
    let http: HttpTestingController;

    beforeEach(() => {
        TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
        service = TestBed.inject(PetCareService);
        http = TestBed.inject(HttpTestingController);
    });

    afterEach(() => http.verify());

    it("uses pet-scoped profile, record and weight endpoints", () => {
        service.getProfile(7).subscribe();
        const profile = http.expectOne("api/pets/7/profile");
        expect(profile.request.method).toBe("GET");
        profile.flush({
            id: 7, birthDate: null, birthDateEstimated: false, sex: "unknown",
            neutered: null, microchipNumber: null, colour: null, status: "active", notes: null
        });
        service.getRecords(7).subscribe();
        expect(http.expectOne("api/pets/7/records").request.method).toBe("GET");
        service.getWeights(7).subscribe();
        expect(http.expectOne("api/pets/7/weights").request.method).toBe("GET");
    });

    it("posts validated care entries to the selected pet", () => {
        service.addWeight(7, "2026-02-01", 12000).subscribe();
        const weight = http.expectOne("api/pets/7/weights");
        expect(weight.request.method).toBe("POST");
        expect(weight.request.body).toEqual({ measuredOn: "2026-02-01", weightGrams: 12000 });
        weight.flush({ id: 1, petId: 7, measuredOn: "2026-02-01", weightGrams: 12000 });
    });
});
