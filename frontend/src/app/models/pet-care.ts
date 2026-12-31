export type PetSex = "female" | "male" | "unknown";
export type PetStatus = "active" | "deceased" | "rehomed";
export type HealthRecordKind =
    | "vaccination" | "deworming" | "flea_tick" | "medication"
    | "vet_visit" | "surgery" | "test" | "other";

export interface PetProfile {
    id: number;
    birthDate: string | null;
    birthDateEstimated: boolean;
    sex: PetSex;
    neutered: boolean | null;
    microchipNumber: string | null;
    colour: string | null;
    status: PetStatus;
    notes: string | null;
}

export interface HealthRecord {
    id: number;
    petId: number;
    kind: HealthRecordKind;
    title: string;
    performedOn: string;
    nextDueOn: string | null;
    repeatEveryDays: number | null;
    providerId: number | null;
    batchOrDose: string | null;
    costCents: number | null;
    notes: string | null;
    createdAt?: string;
    completedAt?: string | null;
    nextRecordId?: number | null;
}

export interface WeightEntry {
    id: number;
    petId: number;
    measuredOn: string;
    weightGrams: number;
}

export interface HealthRecordDraft {
    kind: HealthRecordKind;
    title: string;
    performedOn: string;
    nextDueOn: string;
    repeatEveryDays: number | null;
    providerId: number | null;
    batchOrDose: string;
    costCents: number | null;
    notes: string;
}
