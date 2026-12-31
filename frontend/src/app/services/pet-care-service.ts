import { HttpClient } from "@angular/common/http";
import { Injectable, inject } from "@angular/core";
import { Observable } from "rxjs";
import { HealthRecord, HealthRecordDraft, PetProfile, WeightEntry } from "../models/pet-care";

@Injectable({ providedIn: "root" })
export class PetCareService {
    private readonly http = inject(HttpClient);

    getProfile(petId: number): Observable<PetProfile> {
        return this.http.get<PetProfile>(`api/pets/${petId}/profile`);
    }

    updateProfile(petId: number, profile: Omit<PetProfile, "id">): Observable<PetProfile> {
        return this.http.put<PetProfile>(`api/pets/${petId}/profile`, profile);
    }

    getRecords(petId: number): Observable<HealthRecord[]> {
        return this.http.get<HealthRecord[]>(`api/pets/${petId}/records`);
    }

    addRecord(petId: number, record: HealthRecordDraft): Observable<HealthRecord> {
        return this.http.post<HealthRecord>(`api/pets/${petId}/records`, record);
    }

    updateRecord(petId: number, recordId: number, record: HealthRecordDraft): Observable<HealthRecord> {
        return this.http.put<HealthRecord>(`api/pets/${petId}/records/${recordId}`, record);
    }

    deleteRecord(petId: number, recordId: number): Observable<void> {
        return this.http.delete<void>(`api/pets/${petId}/records/${recordId}`);
    }

    getWeights(petId: number): Observable<WeightEntry[]> {
        return this.http.get<WeightEntry[]>(`api/pets/${petId}/weights`);
    }

    addWeight(petId: number, measuredOn: string, weightGrams: number): Observable<WeightEntry> {
        return this.http.post<WeightEntry>(`api/pets/${petId}/weights`, { measuredOn, weightGrams });
    }

    deleteWeight(petId: number, weightId: number): Observable<void> {
        return this.http.delete<void>(`api/pets/${petId}/weights/${weightId}`);
    }
}
