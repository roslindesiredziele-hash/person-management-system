import { Component, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Person } from '../../models/person_model-Front';
import { PersonService } from '../../services/person-service';

@Component({
  imports: [FormsModule],
  selector: 'app-person-tab',
  styleUrl: './person-tab.css',
  templateUrl: './person-tab.html',
})
export class PersonTab {
  private readonly personServ = inject(PersonService);
  protected readonly peopleTab = this.personServ.peopleR;

  protected searchTerm = '';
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
    return this.peopleTab().filter(person =>
      !term ||
      person.name.toLowerCase().includes(term) ||
      person.surname.toLowerCase().includes(term) ||
      (person.pet ?? '').toLowerCase().includes(term)
    );
  }

  protected visiblePeople(): Person[] {
    const start = (this.page - 1) * this.pageSize;
    return this.filteredPeople().slice(start, start + this.pageSize);
  }

  protected pageCount(): number {
    return Math.max(1, Math.ceil(this.filteredPeople().length / this.pageSize));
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
    if (!draft.name.trim() || !draft.surname.trim() || !Number.isInteger(draft.age) || draft.age < 0) {
      this.errorMessage = 'Name and surname are required; age must be a non-negative integer.';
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
}
