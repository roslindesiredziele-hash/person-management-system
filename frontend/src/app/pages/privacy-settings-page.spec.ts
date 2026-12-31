import { provideHttpClient } from "@angular/common/http";
import { HttpTestingController, provideHttpClientTesting } from "@angular/common/http/testing";
import { ComponentFixture, TestBed } from "@angular/core/testing";
import { provideRouter } from "@angular/router";
import { Component } from "@angular/core";
import { PrivacySettingsPage } from "./privacy-settings-page";

@Component({ standalone: true, template: "" })
class LoginRouteStub {}

describe("PrivacySettingsPage", () => {
    let fixture: ComponentFixture<PrivacySettingsPage>;
    let http: HttpTestingController;

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [PrivacySettingsPage],
            providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([{ path: 'login', component: LoginRouteStub }])],
        }).compileComponents();
        http = TestBed.inject(HttpTestingController);
        fixture = TestBed.createComponent(PrivacySettingsPage);
        fixture.detectChanges();
        http.expectOne("api/settings/notifications").flush({
            email: "owner@example.test", emailVerifiedAt: "2026-12-01T00:00:00.000Z",
            daysBefore: [7, 1], timezone: "Europe/Warsaw", enabled: true
        });
        http.expectOne("api/calendar/feeds").flush([]);
        fixture.detectChanges();
    });

    afterEach(() => http.verify());

    it("renders verification status and account export", () => {
        expect(fixture.nativeElement.textContent).toContain("Email verified");
        const link = fixture.nativeElement.querySelector('a[href="api/account/export"]');
        expect(link).toBeTruthy();
    });

    it("saves notification preferences", () => {
        const button = Array.from(
            fixture.nativeElement.querySelectorAll("button") as NodeListOf<HTMLButtonElement>
        ).find(item => item.textContent?.includes("Save notification settings"));
        if (!button) throw new Error("Save settings button not found");
        button.click();
        const update = http.expectOne("api/settings/notifications");
        expect(update.request.method).toBe("PUT");
        expect(update.request.body).toMatchObject({
            email: "owner@example.test", daysBefore: [7, 1],
            timezone: "Europe/Warsaw", enabled: true
        });
        update.flush({
            email: "owner@example.test", emailVerifiedAt: "2026-12-01T00:00:00.000Z",
            daysBefore: [7, 1], timezone: "Europe/Warsaw", enabled: true,
            verificationRequired: false
        });
    });

    it("creates and revokes a private calendar feed", () => {
        const createButton = Array.from(
            fixture.nativeElement.querySelectorAll("button") as NodeListOf<HTMLButtonElement>
        ).find(item => item.textContent?.includes("Create calendar feed"));
        if (!createButton) throw new Error("Create calendar feed button not found");
        createButton.click();
        const create = http.expectOne("api/calendar/feeds");
        expect(create.request.method).toBe("POST");
        expect(create.request.body).toEqual({ expiresInDays: 30 });
        create.flush({
            id: 5, expiresAt: "2027-01-30T00:00:00.000Z",
            path: "/api/calendar/private-token.ics", url: "https://app.example.test/api/calendar/private-token.ics", token: "private-token"
        });
        fixture.detectChanges();
        expect(fixture.nativeElement.textContent).toContain("/api/calendar/private-token.ics");

        const revokeButton = Array.from(
            fixture.nativeElement.querySelectorAll("button") as NodeListOf<HTMLButtonElement>
        ).find(item => item.textContent?.trim() === "Revoke");
        if (!revokeButton) throw new Error("Revoke calendar feed button not found");
        revokeButton.click();
        const revoke = http.expectOne("api/calendar/feeds/5");
        expect(revoke.request.method).toBe("DELETE");
        revoke.flush(null);
        fixture.detectChanges();
        expect(fixture.nativeElement.textContent).toContain("Revoked");
    });

    it("requires explicit confirmation and sends the current password for deletion", () => {
        const password = fixture.nativeElement.querySelector('input[name="deletePassword"]') as HTMLInputElement;
        password.value = "current password";
        password.dispatchEvent(new Event("input"));
        const checkbox = fixture.nativeElement.querySelector('input[name="confirmDeletion"]') as HTMLInputElement;
        checkbox.checked = true;
        checkbox.dispatchEvent(new Event("change"));
        fixture.detectChanges();

        const button = Array.from(
            fixture.nativeElement.querySelectorAll("button") as NodeListOf<HTMLButtonElement>
        ).find(item => item.textContent?.includes("Permanently delete account"));
        if (!button) throw new Error("Delete account button not found");
        button.click();
        const deletion = http.expectOne("api/account");
        expect(deletion.request.method).toBe("DELETE");
        expect(deletion.request.body).toEqual({ password: "current password" });
        deletion.flush(null, { status: 204, statusText: "No Content" });
    });
});
