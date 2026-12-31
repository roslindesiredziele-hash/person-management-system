export interface Pet {
    id?: number;
    name: string;
    species: string;
    breed?: string | null;
    age?: number | null;
    ownerId: number;
    ownerName?: string;
    birthDate?: string | null;
    birthDateEstimated?: number;
    sex?: 'female' | 'male' | 'unknown' | null;
    neutered?: number | null;
    microchipNumber?: string | null;
    colour?: string | null;
    status?: 'active' | 'deceased' | 'rehomed';
    notes?: string | null;
}
