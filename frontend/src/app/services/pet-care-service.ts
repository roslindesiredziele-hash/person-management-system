import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';

export type HealthRecordKind =
  | 'vaccination' | 'deworming' | 'flea_tick' | 'medication'
  | 'vet_visit' | 'surgery' | 'test' | 'other';

export interface HealthRecord {
  id: number;
  petId: number;
  kind: HealthRecordKind;
  title: string;
  performedOn: string;
  nextDueOn: string | null;
  repeatEveryDays: number | null;
  providerId: number | null;
  providerName: string | null;
  batchOrDose: string | null;
  costCents: number | null;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface HealthRecordDraft {
  kind: HealthRecordKind;
  title: string;
  performedOn: string;
  nextDueOn: string | null;
  repeatEveryDays: number | null;
  providerId: number | null;
  batchOrDose: string | null;
  costCents: number | null;
  notes: string | null;
}

export interface WeightEntry {
  id: number;
  petId: number;
  measuredOn: string;
  weightGrams: number;
}

@Injectable({ providedIn: 'root' })
export class PetCareService {
  private readonly http = inject(HttpClient);

  records(petId: number): Observable<HealthRecord[]> {
    return this.http.get<HealthRecord[]>(`api/pets/${petId}/records`);
  }

  createRecord(petId: number, draft: HealthRecordDraft): Observable<HealthRecord> {
    return this.http.post<HealthRecord>(`api/pets/${petId}/records`, draft);
  }

  updateRecord(petId: number, recordId: number, draft: HealthRecordDraft): Observable<HealthRecord> {
    return this.http.put<HealthRecord>(`api/pets/${petId}/records/${recordId}`, draft);
  }

  deleteRecord(petId: number, recordId: number): Observable<void> {
    return this.http.delete<void>(`api/pets/${petId}/records/${recordId}`);
  }

  weights(petId: number): Observable<WeightEntry[]> {
    return this.http.get<WeightEntry[]>(`api/pets/${petId}/weights`);
  }

  addWeight(petId: number, measuredOn: string, weightGrams: number): Observable<WeightEntry> {
    return this.http.post<WeightEntry>(`api/pets/${petId}/weights`, { measuredOn, weightGrams });
  }

  deleteWeight(petId: number, weightId: number): Observable<void> {
    return this.http.delete<void>(`api/pets/${petId}/weights/${weightId}`);
  }
}
