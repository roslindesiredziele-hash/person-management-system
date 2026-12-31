import { Component, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Person } from '../../models/person_model-Front';
import { AuthService } from '../../services/auth-service';
import { PersonService } from '../../services/person-service';

type PersonSortKey = 'id' | 'name' | 'surname' | 'age';

@Component({
  imports: [FormsModule],
  selector: 'app-person-tab',
  styleUrl: './person-tab.css',
  templateUrl: './person-tab.html',
})
export class PersonTab {
  private readonly personServ = inject(PersonService);
  protected readonly auth = inject(AuthService);
  protected readonly peopleTab = this.personServ.peopleR;

  protected searchTerm = '';
  protected minAge: number | null = null;
  protected maxAge: number | null = null;
  protected petFilter: 'any' | 'with' | 'without' = 'any';
  protected sortKey: PersonSortKey = 'id';
  protected sortDirection: 'asc' | 'desc' = 'asc';

  protected page = 1;
  protected readonly pageSize = 10;
  protected editingId: number | null = null;
  protected editDraft: Person | null = null;
  protected errorMessage = '';

  constructor() {
    this.personServ.loadPeople();
  }

  protected filteredPeople(): Person[] {
    const term = this.searchTerm.trim().toLowerCase();
    const filtered = this.peopleTab().filter(person =>
      (!term ||
        person.name.toLowerCase().includes(term) ||
        person.surname.toLowerCase().includes(term) ||
        (person.pet ?? '').toLowerCase().includes(term)) &&
      (this.minAge === null || person.age >= this.minAge) &&
      (this.maxAge === null || person.age <= this.maxAge) &&
      this.matchesPetFilter(person)
    );
    return this.sortPeople(filtered);
  }

  protected visiblePeople(): Person[] {
    const start = (this.page - 1) * this.pageSize;
    return this.filteredPeople().slice(start, start + this.pageSize);
  }

  protected pageCount(): number {
    return Math.max(1, Math.ceil(this.filteredPeople().length / this.pageSize));
  }

  protected hasActiveFilters(): boolean {
    return this.searchTerm.trim() !== '' || this.minAge !== null || this.maxAge !== null ||
      this.petFilter !== 'any' || this.sortKey !== 'id' || this.sortDirection !== 'asc';
  }

  protected resetFilters(): void {
    this.searchTerm = '';
    this.minAge = null;
    this.maxAge = null;
    this.petFilter = 'any';
    this.sortKey = 'id';
    this.sortDirection = 'asc';
    this.page = 1;
  }

  protected initials(person: Person): string {
    return `${person.name.trim().charAt(0)}${person.surname.trim().charAt(0)}`.toUpperCase();
  }

  protected avatarColor(person: Person): string {
    let hash = 0;
    for (const character of `${person.name}${person.surname}`) {
      hash = (hash * 31 + character.charCodeAt(0)) % 360;
    }
    return `hsl(${hash} 45% 36%)`;
  }

  protected startEdit(person: Person): void {
    if (person.id === undefined) return;
    this.editingId = person.id;
    this.editDraft = { ...person };
    this.errorMessage = '';
  }

  protected cancelEdit(): void {
    this.editingId = null;
    this.editDraft = null;
    this.errorMessage = '';
  }

  protected saveEdit(): void {
    if (!this.editDraft || this.editingId === null) return;
    const draft = this.editDraft;
    if (!draft.name.trim() || !draft.surname.trim() || !Number.isSafeInteger(draft.age) || draft.age < 0 || draft.age > 130) {
      this.errorMessage = 'Name and surname are required; age must be a whole number from 0 to 130.';
      return;
    }
    if (draft.phone && !/^[+0-9() -]{1,32}$/.test(draft.phone)) {
      this.errorMessage = 'Enter a valid phone number.';
      return;
    }
    if (draft.email && !/^[^ @]+@[^ @]+[.][^ @]+$/.test(draft.email)) {
      this.errorMessage = 'Enter a valid email address.';
      return;
    }

    this.personServ.updatePerson(this.editingId, draft).subscribe({
      next: () => this.cancelEdit(),
      error: () => this.errorMessage = 'Unable to update this person. Please try again.'
    });
  }

  protected deletePerson(person: Person): void {
    if (!Number.isInteger(person.id)) return;

    this.errorMessage = '';
    this.personServ.deletePerson(person.id!).subscribe({
      next: () => {
        if (this.editingId === person.id) this.cancelEdit();
        this.page = 1;
      },
      error: () => this.errorMessage = 'Unable to delete this person. Please try again.'
    });
  }

  protected previousPage(): void {
    this.page = Math.max(1, this.page - 1);
  }

  protected nextPage(): void {
    this.page = Math.min(this.pageCount(), this.page + 1);
  }

  protected onSearchChange(): void {
    this.page = 1;
  }

  private matchesPetFilter(person: Person): boolean {
    if (this.petFilter === 'any') return true;
    const hasPet = !!person.pet?.trim() || (person.petCount ?? 0) > 0;
    return this.petFilter === 'with' ? hasPet : !hasPet;
  }

  private sortPeople(people: Person[]): Person[] {
    const direction = this.sortDirection === 'asc' ? 1 : -1;
    const key = this.sortKey;
    return [...people].sort((a, b) => {
      const result = key === 'name' || key === 'surname'
        ? a[key].localeCompare(b[key], undefined, { sensitivity: 'base' })
        : (a[key] ?? 0) - (b[key] ?? 0);
      return result !== 0 ? result * direction : (a.id ?? 0) - (b.id ?? 0);
    });
  }
}
