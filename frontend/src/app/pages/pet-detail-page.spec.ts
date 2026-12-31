import { provideHttpClient } from "@angular/common/http";
import { HttpTestingController, provideHttpClientTesting } from "@angular/common/http/testing";
import { ComponentFixture, TestBed } from "@angular/core/testing";
import { ActivatedRoute } from "@angular/router";
import { PetDetailPage } from "./pet-detail-page";

describe("PetDetailPage", () => {
    let fixture: ComponentFixture<PetDetailPage>;
    let http: HttpTestingController;

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [PetDetailPage],
            providers: [
                provideHttpClient(),
                provideHttpClientTesting(),
                { provide: ActivatedRoute, useValue: { snapshot: { paramMap: { get: () => "7" } } } },
            ],
        }).compileComponents();
        http = TestBed.inject(HttpTestingController);
        fixture = TestBed.createComponent(PetDetailPage);
        fixture.detectChanges();

        http.expectOne("api/pets/7").flush({
            id: 7, name: "Rex", species: "dog", ownerId: 1, ownerName: "Grace Hopper"
        });
        http.expectOne("api/pets/7/profile").flush({
            id: 7, birthDate: "2020-05-10", birthDateEstimated: true, sex: "male",
            neutered: true, microchipNumber: null, colour: "Brown", status: "active", notes: null
        });
        http.expectOne("api/pets/7/records").flush([{
            id: 1, petId: 7, kind: "vaccination", title: "Annual vaccination",
            performedOn: "2026-01-15", nextDueOn: "2027-01-15", repeatEveryDays: 365,
            providerId: null, batchOrDose: null, costCents: null, notes: null
        }]);
        http.expectOne("api/pets/7/weights").flush([
            { id: 1, petId: 7, measuredOn: "2026-01-15", weightGrams: 12500 }
        ]);
        http.expectOne("api/pets/7/household").flush({ owner: { userId: 1, username: "owner" }, members: [], currentRole: "owner" });
        http.expectOne("api/pets/7/share-links").flush([]);
        fixture.detectChanges();
    });

    afterEach(() => http.verify());

    it("loads the pet profile, care timeline and weight history", () => {
        const text = fixture.nativeElement.textContent;
        expect(text).toContain("Rex");
        expect(text).toContain("Annual vaccination");
        expect(text).toContain("12.50 kg");
        expect(text).toContain("Pet profile");
    });

    it("edits an existing care record", () => {
        const buttons = Array.from(
            fixture.nativeElement.querySelectorAll("button") as NodeListOf<HTMLButtonElement>
        );
        const edit = buttons.find(item => item.textContent?.trim() === "Edit");
        if (!edit) throw new Error("Edit care record button not found");
        edit.click();
        fixture.detectChanges();

        const title = fixture.nativeElement.querySelector('input[name="title"]') as HTMLInputElement;
        title.value = "Booster vaccination";
        title.dispatchEvent(new Event("input"));
        fixture.detectChanges();

        const save = Array.from(
            fixture.nativeElement.querySelectorAll("button") as NodeListOf<HTMLButtonElement>
        ).find(item => item.textContent?.includes("Save care record"));
        if (!save) throw new Error("Save care record button not found");
        save.click();

        const update = http.expectOne("api/pets/7/records/1");
        expect(update.request.method).toBe("PUT");
        expect(update.request.body.title).toBe("Booster vaccination");
        update.flush({
            id: 1, petId: 7, kind: "vaccination", title: "Booster vaccination",
            performedOn: "2026-01-15", nextDueOn: "2027-01-15", repeatEveryDays: 365,
            providerId: null, batchOrDose: null, costCents: null, notes: null
        });
        fixture.detectChanges();
        expect(fixture.nativeElement.textContent).toContain("Booster vaccination");
    });

    it("creates and revokes a read-only share link", () => {
        const createButton = Array.from(
            fixture.nativeElement.querySelectorAll("button") as NodeListOf<HTMLButtonElement>
        ).find(item => item.textContent?.includes("Create share link"));
        if (!createButton) throw new Error("Create share link button not found");
        createButton.click();
        const create = http.expectOne("api/pets/7/share-links");
        expect(create.request.method).toBe("POST");
        expect(create.request.body).toEqual({ expiresInDays: 7 });
        create.flush({
            id: 8, scope: "summary", expiresAt: "2027-01-07T00:00:00.000Z",
            path: "/api/shared/secure-token", token: "secure-token"
        });
        fixture.detectChanges();
        expect(fixture.nativeElement.textContent).toContain("/api/shared/secure-token");

        const revokeButton = Array.from(
            fixture.nativeElement.querySelectorAll("button") as NodeListOf<HTMLButtonElement>
        ).find(item => item.textContent?.trim() === "Revoke");
        if (!revokeButton) throw new Error("Revoke share link button not found");
        revokeButton.click();
        const revoke = http.expectOne("api/pets/7/share-links/8");
        expect(revoke.request.method).toBe("DELETE");
        revoke.flush(null);
        fixture.detectChanges();
        expect(fixture.nativeElement.textContent).toContain("Revoked");
    });

    it("saves the profile using the pet-scoped endpoint", () => {
        const buttons = Array.from(
            fixture.nativeElement.querySelectorAll("button") as NodeListOf<HTMLButtonElement>
        );
        const button = buttons.find(item => item.textContent?.includes("Save profile"));
        if (!button) throw new Error("Save profile button not found");
        button.click();
        const update = http.expectOne("api/pets/7/profile");
        expect(update.request.method).toBe("PUT");
        expect(update.request.body).toMatchObject({
            birthDate: "2020-05-10", birthDateEstimated: true, sex: "male",
            neutered: true, colour: "Brown", status: "active"
        });
        update.flush({
            id: 7, birthDate: "2020-05-10", birthDateEstimated: true, sex: "male",
            neutered: true, microchipNumber: null, colour: "Brown", status: "active", notes: null
        });
    });
});
