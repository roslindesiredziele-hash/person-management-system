import { HttpClient } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { Observable, tap } from 'rxjs';
import { Pet } from '../models/pet_model-Front';

@Injectable({ providedIn: 'root' })
export class PetService {
    private readonly http = inject(HttpClient);
    private readonly url = 'api/pets';

    private readonly _pets = signal<Pet[]>([]);
    readonly petsR = this._pets.asReadonly();

    loadPets(): void {
        this.http.get<Pet[]>(this.url).subscribe({
            next: (data) => this._pets.set(data),
            error: () => console.error('problem with getting pets')
        });
    }

    getPet(id: number): Observable<Pet> {
        return this.http.get<Pet>(`${this.url}/${id}`);
    }

    savePet(pet: Pet): Observable<Pet> {
        return this.http.post<Pet>(this.url, pet).pipe(tap(() => this.loadPets()));
    }

    updatePet(id: number, pet: Pet): Observable<Pet> {
        return this.http.put<Pet>(`${this.url}/${id}`, pet).pipe(tap(() => this.loadPets()));
    }

    deletePet(id: number): Observable<{ message: string }> {
        return this.http.delete<{ message: string }>(`${this.url}/${id}`).pipe(tap(() => this.loadPets()));
    }
}
