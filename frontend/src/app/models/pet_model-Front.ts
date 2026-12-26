export interface Pet {
    id?: number;
    name: string;
    species: string;
    breed?: string | null;
    age?: number | null;
    ownerId: number;
    ownerName?: string;
}
