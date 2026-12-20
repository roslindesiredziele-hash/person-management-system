import { HttpClient } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { Person } from '../models/person_model-Front';
import { Observable, tap } from 'rxjs';

@Injectable({ providedIn: 'root' })
export class PersonService {
    private readonly http = inject(HttpClient);
    private readonly url = "api/persons";

    private readonly _persons = signal<Person[]>([]);
    readonly peopleR = this._persons.asReadonly();

    loadPeople(): void {
        this.http.get<Person[]>(this.url).subscribe(
            {
                next: (data) => {
                    console.log("Persons loaded successfully:", data);
                    this._persons.set(data);
                },
                error: () => {
                    console.error("problem with getting data:");
                }
            }
        );
    }

    updatePerson(id: number, pers: Person): Observable<Person> {
        return this.http.put<Person>(`${this.url}/${id}`, pers).pipe(
            tap(() => this.loadPeople())
        );
    }

    deletePerson(id: number): Observable<{ message: string }> {
        return this.http.delete<{ message: string }>(`${this.url}/${id}`).pipe(
            tap(() => this.loadPeople())
        );
    }

    savePerson(pers: Person): Observable<Person> {
        return this.http.post<Person>(this.url,pers).pipe(
            tap(
                () => {
                    this.loadPeople();
                },
                (error) => {
                    console.error("problem with saving data:", error);
                }
            )
        );
    }  
}
