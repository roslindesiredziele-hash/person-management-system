import { DatePipe } from "@angular/common";
import { HttpClient, HttpErrorResponse } from "@angular/common/http";
import { Component, inject, signal } from "@angular/core";
import { FormsModule } from "@angular/forms";
import { ActivatedRoute, RouterLink } from "@angular/router";

type Member = { id: number; userId: number; username: string; role: "editor" | "viewer"; createdAt: string };
type Course = { id: number; medicationName: string; instructions: string | null; startOn: string; endOn: string | null };
type Dose = { id: number; scheduledAt: string; amount: string; administeredAt: string | null; notes: string | null };
type DocumentItem = { id: number; filename: string; mediaType: string; sizeBytes: number; createdAt: string };
type Household = { owner: { userId: number; username: string }; members: Member[]; currentRole: "owner" | "editor" | "viewer" };

@Component({
    selector: "app-pet-shared-care-page",
    standalone: true,
    imports: [FormsModule, RouterLink, DatePipe],
    templateUrl: "./pet-shared-care-page.html",
    styleUrl: "./pet-shared-care-page.css",
})
export class PetSharedCarePage {
    private readonly http = inject(HttpClient);
    protected readonly petId = Number(inject(ActivatedRoute).snapshot.paramMap.get("id"));
    protected readonly household = signal<Household | null>(null);
    protected readonly courses = signal<Course[]>([]);
    protected readonly doses = signal<Dose[]>([]);
    protected readonly documents = signal<DocumentItem[]>([]);
    protected readonly selectedCourseId = signal<number | null>(null);
    protected readonly error = signal("");
    protected readonly message = signal("");
    protected readonly busy = signal(false);

    protected canWrite(): boolean {
        const role = this.household()?.currentRole;
        return role === "owner" || role === "editor";
    }
    protected username = "";
    protected role: "editor" | "viewer" = "viewer";
    protected course = { medicationName: "", instructions: "", startOn: new Date().toISOString().slice(0, 10), endOn: "" };
    protected dose = { scheduledAt: this.localDateTimeNow(), amount: "", administeredAt: "", notes: "" };
    protected selectedFile: File | null = null;

    constructor() {
        if (!Number.isSafeInteger(this.petId) || this.petId <= 0) {
            this.error.set("Invalid pet identifier.");
            return;
        }
        this.reload();
    }

    protected reload(): void {
        this.http.get<Household>("api/pets/" + this.petId + "/household").subscribe({
            next: value => this.household.set(value), error: failure => this.fail(failure),
        });
        this.http.get<Course[]>("api/pets/" + this.petId + "/medication-courses").subscribe({
            next: value => this.courses.set(value), error: failure => this.fail(failure),
        });
        this.loadDocuments();
    }

    protected grant(): void {
        this.http.post("api/pets/" + this.petId + "/household", { username: this.username, role: this.role }).subscribe({
            next: () => { this.username = ""; this.message.set("Household access saved."); this.reload(); },
            error: failure => this.fail(failure),
        });
    }

    protected revoke(member: Member): void {
        this.http.delete("api/pets/" + this.petId + "/household/" + member.userId).subscribe({
            next: () => { this.message.set("Access revoked."); this.reload(); },
            error: failure => this.fail(failure),
        });
    }

    protected addCourse(): void {
        this.http.post<Course>("api/pets/" + this.petId + "/medication-courses", {
            ...this.course, endOn: this.course.endOn || null,
        }).subscribe({
            next: value => { this.courses.update(items => [value, ...items]); this.course = { medicationName: "", instructions: "", startOn: new Date().toISOString().slice(0, 10), endOn: "" }; this.message.set("Medication course created."); },
            error: failure => this.fail(failure),
        });
    }

    protected removeCourse(course: Course): void {
        this.http.delete("api/pets/" + this.petId + "/medication-courses/" + course.id).subscribe({
            next: () => { this.courses.update(items => items.filter(item => item.id !== course.id)); if (this.selectedCourseId() === course.id) { this.selectedCourseId.set(null); this.doses.set([]); } },
            error: failure => this.fail(failure),
        });
    }

    protected selectCourse(course: Course): void {
        this.selectedCourseId.set(course.id);
        this.http.get<Dose[]>("api/pets/" + this.petId + "/medication-courses/" + course.id + "/doses").subscribe({
            next: value => this.doses.set(value), error: failure => this.fail(failure),
        });
    }

    protected addDose(): void {
        const courseId = this.selectedCourseId();
        if (courseId === null) return;
        this.http.post<Dose>("api/pets/" + this.petId + "/medication-courses/" + courseId + "/doses", {
            scheduledAt: new Date(this.dose.scheduledAt).toISOString(),
            amount: this.dose.amount,
            administeredAt: this.dose.administeredAt ? new Date(this.dose.administeredAt).toISOString() : null,
            notes: this.dose.notes || null,
        }).subscribe({
            next: value => { this.doses.update(items => [...items, value]); this.dose = { scheduledAt: this.localDateTimeNow(), amount: "", administeredAt: "", notes: "" }; this.message.set("Dose record added."); },
            error: failure => this.fail(failure),
        });
    }

    protected removeDose(dose: Dose): void {
        const courseId = this.selectedCourseId();
        if (courseId === null) return;
        this.http.delete("api/pets/" + this.petId + "/medication-courses/" + courseId + "/doses/" + dose.id).subscribe({
            next: () => this.doses.update(items => items.filter(item => item.id !== dose.id)),
            error: failure => this.fail(failure),
        });
    }

    protected chooseFile(event: Event): void {
        this.selectedFile = (event.target as HTMLInputElement).files?.[0] ?? null;
    }

    protected upload(): void {
        if (!this.selectedFile) return;
        const data = new FormData();
        data.append("file", this.selectedFile);
        this.http.post("api/pets/" + this.petId + "/documents", data).subscribe({
            next: () => { this.selectedFile = null; this.message.set("Document uploaded."); this.loadDocuments(); },
            error: failure => this.fail(failure),
        });
    }

    protected download(document: DocumentItem): void {
        this.http.get("api/pets/" + this.petId + "/documents/" + document.id + "/download", { responseType: "blob" }).subscribe({
            next: blob => {
                const url = URL.createObjectURL(blob);
                const anchor = window.document.createElement("a");
                anchor.href = url;
                anchor.download = document.filename;
                anchor.click();
                URL.revokeObjectURL(url);
            },
            error: failure => this.fail(failure),
        });
    }

    protected removeDocument(document: DocumentItem): void {
        this.http.delete("api/pets/" + this.petId + "/documents/" + document.id).subscribe({
            next: () => this.documents.update(items => items.filter(item => item.id !== document.id)),
            error: failure => this.fail(failure),
        });
    }

    private localDateTimeNow(): string {
        const now = new Date();
        const local = new Date(now.getTime() - now.getTimezoneOffset() * 60_000);
        return local.toISOString().slice(0, 16);
    }

    private loadDocuments(): void {
        this.http.get<DocumentItem[]>("api/pets/" + this.petId + "/documents").subscribe({
            next: value => this.documents.set(value), error: failure => this.fail(failure),
        });
    }

    private fail(failure: HttpErrorResponse): void {
        this.busy.set(false);
        this.error.set(failure.error?.error ?? "The request failed. Please try again.");
    }
}
