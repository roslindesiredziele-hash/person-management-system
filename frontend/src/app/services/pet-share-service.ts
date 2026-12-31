import { HttpClient } from "@angular/common/http";
import { Injectable, inject } from "@angular/core";
import { Observable } from "rxjs";
import { CreatedPetShareLink, PetShareLink } from "../models/pet-share-link";

@Injectable({ providedIn: "root" })
export class PetShareService {
    private readonly http = inject(HttpClient);

    list(petId: number): Observable<PetShareLink[]> {
        return this.http.get<PetShareLink[]>(`api/pets/${petId}/share-links`);
    }

    create(petId: number, expiresInDays: number): Observable<CreatedPetShareLink> {
        return this.http.post<CreatedPetShareLink>(`api/pets/${petId}/share-links`, { expiresInDays });
    }

    revoke(petId: number, linkId: number): Observable<void> {
        return this.http.delete<void>(`api/pets/${petId}/share-links/${linkId}`);
    }
}
