import { DatePipe } from "@angular/common";
import { HttpClient, HttpErrorResponse } from "@angular/common/http";
import { Component, inject, signal } from "@angular/core";
import { FormsModule } from "@angular/forms";
import { ActivatedRoute, RouterLink } from "@angular/router";
import { Pet } from "../models/pet_model-Front";
import { HealthRecord, HealthRecordDraft, PetProfile, WeightEntry } from "../models/pet-care";
import { CreatedPetShareLink, PetShareLink } from "../models/pet-share-link";
import { PetService } from "../services/pet-service";
import { PetCareService } from "../services/pet-care-service";
import { PetShareService } from "../services/pet-share-service";

@Component({
    selector: "app-pet-detail-page",
    standalone: true,
    imports: [FormsModule, RouterLink, DatePipe],
    templateUrl: "./pet-detail-page.html",
    styleUrl: "./pet-detail-page.css",
})
export class PetDetailPage {
    private readonly route = inject(ActivatedRoute);
    private readonly http = inject(HttpClient);
    private readonly petsApi = inject(PetService);
    private readonly careApi = inject(PetCareService);
    private readonly shareApi = inject(PetShareService);
    protected readonly petId = Number(this.route.snapshot.paramMap.get("id"));

    protected readonly pet = signal<Pet | null>(null);
    protected readonly profile = signal<PetProfile | null>(null);
    protected readonly records = signal<HealthRecord[]>([]);
    protected readonly weights = signal<WeightEntry[]>([]);
    protected readonly shareLinks = signal<PetShareLink[]>([]);
    protected readonly currentRole = signal<"owner" | "editor" | "viewer" | null>(null);

    protected canWrite(): boolean {
        return this.currentRole() === "owner" || this.currentRole() === "editor";
    }

    protected canManageShareLinks(): boolean {
        return this.currentRole() === "owner";
    }
    protected readonly newShareLink = signal<CreatedPetShareLink | null>(null);
    protected readonly shareBusy = signal(false);
    protected shareExpiryDays = 7;
    protected readonly errorMessage = signal("");
    protected readonly successMessage = signal("");
    protected readonly busy = signal(false);

    protected profileDraft = {
        birthDate: "",
        birthDateEstimated: false,
        sex: "unknown" as PetProfile["sex"],
        neutered: null as boolean | null,
        microchipNumber: "",
        colour: "",
        status: "active" as PetProfile["status"],
        notes: "",
    };

    protected recordDraft: HealthRecordDraft = this.blankRecord();
    protected readonly editingRecordId = signal<number | null>(null);
    protected weightDate = new Date().toISOString().slice(0, 10);
    protected weightGrams: number | null = null;

    constructor() {
        if (!Number.isSafeInteger(this.petId) || this.petId <= 0) {
            this.errorMessage.set("Invalid pet identifier.");
            return;
        }
        this.load();
    }

    protected saveProfile(): void {
        const profile = this.profileDraft;
        this.busy.set(true);
        this.clearMessages();
        this.careApi.updateProfile(this.petId, {
            birthDate: profile.birthDate || null,
            birthDateEstimated: profile.birthDateEstimated,
            sex: profile.sex,
            neutered: profile.neutered,
            microchipNumber: profile.microchipNumber.trim() || null,
            colour: profile.colour.trim() || null,
            status: profile.status,
            notes: profile.notes.trim() || null,
        }).subscribe({
            next: value => {
                this.profile.set(value);
                this.busy.set(false);
                this.successMessage.set("Pet profile saved.");
            },
            error: failure => this.fail("save profile", failure),
        });
    }

    protected addRecord(): void {
        if (!this.recordDraft.title.trim() || !this.recordDraft.performedOn) {
            this.errorMessage.set("A title and performed date are required.");
            return;
        }
        this.busy.set(true);
        this.clearMessages();
        const draft = {
            ...this.recordDraft,
            title: this.recordDraft.title.trim(),
            nextDueOn: this.recordDraft.nextDueOn || "",
            batchOrDose: this.recordDraft.batchOrDose.trim(),
            notes: this.recordDraft.notes.trim(),
        };
        const editingId = this.editingRecordId();
        const save = editingId === null
            ? this.careApi.addRecord(this.petId, draft)
            : this.careApi.updateRecord(this.petId, editingId, draft);
        save.subscribe({
            next: record => {
                this.records.update(items => {
                    const nextItems = editingId === null
                        ? [...items, record]
                        : items.map(item => item.id === editingId ? record : item);
                    return nextItems.sort((a, b) => b.performedOn.localeCompare(a.performedOn));
                });
                this.recordDraft = this.blankRecord();
                this.editingRecordId.set(null);
                this.busy.set(false);
                this.successMessage.set(editingId === null ? "Care record added." : "Care record updated.");
            },
            error: failure => this.fail(editingId === null ? "add care record" : "update care record", failure),
        });
    }

    protected editRecord(record: HealthRecord): void {
        this.editingRecordId.set(record.id);
        this.recordDraft = {
            kind: record.kind,
            title: record.title,
            performedOn: record.performedOn,
            nextDueOn: record.nextDueOn ?? "",
            repeatEveryDays: record.repeatEveryDays,
            providerId: record.providerId,
            batchOrDose: record.batchOrDose ?? "",
            costCents: record.costCents,
            notes: record.notes ?? "",
        };
        this.clearMessages();
    }

    protected cancelRecordEdit(): void {
        this.editingRecordId.set(null);
        this.recordDraft = this.blankRecord();
        this.clearMessages();
    }

    protected deleteRecord(record: HealthRecord): void {
        this.careApi.deleteRecord(this.petId, record.id).subscribe({
            next: () => this.records.update(items => items.filter(item => item.id !== record.id)),
            error: failure => this.fail("delete care record", failure),
        });
    }

    protected addWeight(): void {
        if (!this.weightDate || this.weightGrams === null || !Number.isSafeInteger(this.weightGrams) || this.weightGrams <= 0) {
            this.errorMessage.set("Enter a valid date and a positive weight in grams.");
            return;
        }
        this.busy.set(true);
        this.clearMessages();
        this.careApi.addWeight(this.petId, this.weightDate, this.weightGrams).subscribe({
            next: entry => {
                this.weights.update(items => [...items, entry].sort((a, b) => a.measuredOn.localeCompare(b.measuredOn)));
                this.weightGrams = null;
                this.busy.set(false);
                this.successMessage.set("Weight entry added.");
            },
            error: failure => this.fail("add weight", failure),
        });
    }

    protected deleteWeight(entry: WeightEntry): void {
        this.careApi.deleteWeight(this.petId, entry.id).subscribe({
            next: () => this.weights.update(items => items.filter(item => item.id !== entry.id)),
            error: failure => this.fail("delete weight", failure),
        });
    }

    protected createShareLink(): void {
        this.shareBusy.set(true);
        this.clearMessages();
        this.shareApi.create(this.petId, this.shareExpiryDays).subscribe({
            next: link => {
                this.newShareLink.set(link);
                this.shareLinks.update(items => [{
                    id: link.id, scope: link.scope, expiresAt: link.expiresAt,
                    revokedAt: null, lastUsedAt: null, createdAt: new Date().toISOString()
                }, ...items]);
                this.shareBusy.set(false);
                this.successMessage.set("Read-only share link created. Copy it now; the token is shown only once.");
            },
            error: failure => this.fail("create share link", failure),
        });
    }

    protected shareLinkStatus(link: PetShareLink): string {
        if (link.revokedAt) return "Revoked";
        return Date.parse(link.expiresAt) <= Date.now() ? "Expired" : "Active";
    }

    protected revokeShareLink(link: PetShareLink): void {
        this.shareBusy.set(true);
        this.shareApi.revoke(this.petId, link.id).subscribe({
            next: () => {
                this.shareLinks.update(items => items.map(item =>
                    item.id === link.id ? { ...item, revokedAt: new Date().toISOString() } : item
                ));
                this.shareBusy.set(false);
                this.successMessage.set("Share link revoked.");
            },
            error: failure => this.fail("revoke share link", failure),
        });
    }

    protected formatWeight(grams: number): string {
        return (grams / 1000).toFixed(2) + " kg";
    }

    private load(): void {
        this.petsApi.getPet(this.petId).subscribe({
            next: value => this.pet.set(value),
            error: failure => this.fail("load pet", failure),
        });
        this.careApi.getProfile(this.petId).subscribe({
            next: value => {
                this.profile.set(value);
                this.profileDraft = {
                    birthDate: value.birthDate ?? "",
                    birthDateEstimated: value.birthDateEstimated,
                    sex: value.sex,
                    neutered: value.neutered,
                    microchipNumber: value.microchipNumber ?? "",
                    colour: value.colour ?? "",
                    status: value.status,
                    notes: value.notes ?? "",
                };
            },
            error: failure => this.fail("load profile", failure),
        });
        this.careApi.getRecords(this.petId).subscribe({
            next: value => this.records.set(value),
            error: failure => this.fail("load care records", failure),
        });
        this.careApi.getWeights(this.petId).subscribe({
            next: value => this.weights.set(value),
            error: failure => this.fail("load weights", failure),
        });
        this.http.get<{ currentRole: "owner" | "editor" | "viewer" }>("api/pets/" + this.petId + "/household").subscribe({
            next: household => {
                this.currentRole.set(household.currentRole);
                if (household.currentRole === "owner") {
                    this.shareApi.list(this.petId).subscribe({
                        next: value => this.shareLinks.set(value),
                        error: failure => this.fail("load share links", failure),
                    });
                }
            },
            error: failure => this.fail("load household access", failure),
        });
    }

    private blankRecord(): HealthRecordDraft {
        return {
            kind: "vaccination",
            title: "",
            performedOn: new Date().toISOString().slice(0, 10),
            nextDueOn: "",
            repeatEveryDays: null,
            providerId: null,
            batchOrDose: "",
            costCents: null,
            notes: "",
        };
    }

    private clearMessages(): void {
        this.errorMessage.set("");
        this.successMessage.set("");
    }

    private fail(action: string, failure: HttpErrorResponse): void {
        this.busy.set(false);
        this.shareBusy.set(false);
        const detail = failure.error?.error;
        this.errorMessage.set(detail ? `Unable to ${action}: ${detail}.` : `Unable to ${action}. Please try again.`);
    }
}
