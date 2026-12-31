export interface PetShareLink {
    id: number;
    scope: "summary";
    expiresAt: string;
    revokedAt: string | null;
    lastUsedAt: string | null;
    createdAt: string;
}

export interface CreatedPetShareLink {
    id: number;
    scope: "summary";
    expiresAt: string;
    path: string;
    token: string;
}
