import { HttpErrorResponse } from '@angular/common/http';
import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { Pet } from '../../models/pet_model-Front';
import { AuthService } from '../../services/auth-service';
import { PersonService } from '../../services/person-service';
import { PetService } from '../../services/pet-service';

type PetSortKey = 'id' | 'name' | 'species' | 'age' | 'owner';

interface PetDraft {
  name: string;
  species: string;
  breed: string;
  age: number | null;
  ownerId: number | null;
  birthDate: string;
  birthDateEstimated: boolean;
  sex: 'female' | 'male' | 'unknown' | '';
  neutered: boolean | null;
  microchipNumber: string;
  colour: string;
  status: 'active' | 'deceased' | 'rehomed';
  notes: string;
}

@Component({
  imports: [FormsModule, RouterLink],
  selector: 'app-pet-tab',
  styleUrl: './pet-tab.css',
  templateUrl: './pet-tab.html',
})
export class PetTab {
  private readonly petServ = inject(PetService);
  private readonly personServ = inject(PersonService);
  protected readonly auth = inject(AuthService);

  protected readonly pets = this.petServ.petsR;
  protected readonly people = this.personServ.peopleR;

  protected readonly search = signal('');
  protected readonly speciesFilter = signal('all');
  protected readonly ownerFilter = signal('all');
  protected readonly sortKey = signal<PetSortKey>('id');
  protected readonly sortDirection = signal<'asc' | 'desc'>('asc');
  protected readonly page = signal(1);
  protected readonly pageSize = 8;

  protected readonly today = new Date().toISOString().slice(0, 10);
  protected readonly busy = signal(false);
  protected readonly errorMessage = signal('');
  protected readonly editingId = signal<number | null>(null);

  protected newPet: PetDraft = this.blank();
  protected editDraft: PetDraft | null = null;

  protected readonly species = computed(() => {
    const byKey = new Map<string, string>();
    for (const pet of this.pets()) {
      const label = pet.species.trim();
      if (label && !byKey.has(label.toLowerCase())) byKey.set(label.toLowerCase(), label);
    }
    return [...byKey.values()].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
  });

  protected readonly filtered = computed(() => {
    const term = this.search().trim().toLowerCase();
    const species = this.speciesFilter().toLowerCase();
    const owner = this.ownerFilter();

    const matches = this.pets().filter(pet =>
      (!term ||
        pet.name.toLowerCase().includes(term) ||
        pet.species.toLowerCase().includes(term) ||
        (pet.breed ?? '').toLowerCase().includes(term) ||
        (pet.ownerName ?? '').toLowerCase().includes(term)) &&
      (species === 'all' || pet.species.toLowerCase() === species) &&
      (owner === 'all' || String(pet.ownerId) === owner)
    );
    return this.sortPets(matches);
  });

  protected readonly pageCount = computed(() => Math.max(1, Math.ceil(this.filtered().length / this.pageSize)));

  protected readonly visible = computed(() => {
    const start = (this.page() - 1) * this.pageSize;
    return this.filtered().slice(start, start + this.pageSize);
  });

  protected readonly hasActiveFilters = computed(() =>
    this.search().trim() !== '' || this.speciesFilter() !== 'all' || this.ownerFilter() !== 'all' ||
    this.sortKey() !== 'id' || this.sortDirection() !== 'asc');

  constructor() {
    this.petServ.loadPets();
    this.personServ.loadPeople();
  }

  protected setSearch(value: string): void { this.search.set(value); this.page.set(1); }
  protected setSpecies(value: string): void { this.speciesFilter.set(value); this.page.set(1); }
  protected setOwner(value: string): void { this.ownerFilter.set(value); this.page.set(1); }
  protected setSort(value: PetSortKey): void { this.sortKey.set(value); this.page.set(1); }
  protected setDirection(value: 'asc' | 'desc'): void { this.sortDirection.set(value); this.page.set(1); }

  protected resetFilters(): void {
    this.search.set('');
    this.speciesFilter.set('all');
    this.ownerFilter.set('all');
    this.sortKey.set('id');
    this.sortDirection.set('asc');
    this.page.set(1);
  }

  protected previousPage(): void { this.page.update(page => Math.max(1, page - 1)); }
  protected nextPage(): void { this.page.update(page => Math.min(this.pageCount(), page + 1)); }

  protected addPet(): void {
    const problem = this.validate(this.newPet);
    if (problem) {
      this.errorMessage.set(problem);
      return;
    }

    this.busy.set(true);
    this.errorMessage.set('');
    this.petServ.savePet(this.toPet(this.newPet)).subscribe({
      next: () => {
        this.newPet = this.blank();
        this.busy.set(false);
      },
      error: (failure: HttpErrorResponse) => this.fail('add', failure),
    });
  }

  protected startEdit(pet: Pet): void {
    if (pet.id === undefined) return;
    this.editingId.set(pet.id);
    this.editDraft = {
      name: pet.name,
      species: pet.species,
      breed: pet.breed ?? '',
      age: pet.age ?? null,
      ownerId: pet.ownerId,
      birthDate: pet.birthDate ?? '',
      birthDateEstimated: pet.birthDateEstimated === 1,
      sex: pet.sex ?? '',
      neutered: pet.neutered === null || pet.neutered === undefined ? null : pet.neutered === 1,
      microchipNumber: pet.microchipNumber ?? '',
      colour: pet.colour ?? '',
      status: pet.status ?? 'active',
      notes: pet.notes ?? '',
    };
    this.errorMessage.set('');
  }

  protected cancelEdit(): void {
    this.editingId.set(null);
    this.editDraft = null;
    this.errorMessage.set('');
  }

  protected saveEdit(): void {
    const id = this.editingId();
    if (!this.editDraft || id === null) return;

    const problem = this.validate(this.editDraft);
    if (problem) {
      this.errorMessage.set(problem);
      return;
    }

    this.petServ.updatePet(id, this.toPet(this.editDraft)).subscribe({
      next: () => this.cancelEdit(),
      error: (failure: HttpErrorResponse) => this.fail('update', failure),
    });
  }

  protected deletePet(pet: Pet): void {
    if (pet.id === undefined) return;
    this.errorMessage.set('');
    this.petServ.deletePet(pet.id).subscribe({
      next: () => {
        if (this.editingId() === pet.id) this.cancelEdit();
        this.page.set(1);
      },
      error: (failure: HttpErrorResponse) => this.fail('delete', failure),
    });
  }

  protected initials(pet: Pet): string {
    return pet.name.trim().slice(0, 2).toUpperCase();
  }

  protected avatarColor(pet: Pet): string {
    let hash = 0;
    for (const character of `${pet.name}${pet.species}`) {
      hash = (hash * 31 + character.charCodeAt(0)) % 360;
    }
    return `hsl(${hash} 45% 36%)`;
  }

  private blank(): PetDraft {
    return {
      name: '', species: '', breed: '', age: null, ownerId: null,
      birthDate: '', birthDateEstimated: false, sex: '', neutered: null,
      microchipNumber: '', colour: '', status: 'active', notes: ''
    };
  }

  private validate(draft: PetDraft): string {
    if (!draft.name.trim() || !draft.species.trim()) {
      return 'Name and species are required.';
    }
    if (draft.ownerId === null) {
      return 'Choose an owner.';
    }
    if (draft.age !== null && draft.birthDate === '' && (!Number.isInteger(draft.age) || draft.age < 0 || draft.age > 100)) {
      return 'Age must be a whole number between 0 and 100.';
    }
    if (draft.birthDate && (draft.birthDate > new Date().toISOString().slice(0, 10) || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(draft.birthDate))) {
      return 'Enter a valid birth date that is not in the future.';
    }
    if (draft.microchipNumber.length > 64 || (draft.microchipNumber && !/^[A-Za-z0-9 -]+$/.test(draft.microchipNumber))) {
      return 'Microchip number must contain only letters, digits, spaces or hyphens (maximum 64 characters).';
    }
    if (draft.colour.length > 100 || draft.notes.length > 2000) return 'Colour or notes exceed the allowed length.';
    return '';
  }

  private toPet(draft: PetDraft): Pet {
    return {
      name: draft.name.trim(),
      species: draft.species.trim(),
      breed: draft.breed.trim() || null,
      age: draft.birthDate ? null : draft.age,
      ownerId: draft.ownerId as number,
      birthDate: draft.birthDate || null,
      birthDateEstimated: draft.birthDateEstimated,
      sex: draft.sex || null,
      neutered: draft.neutered,
      microchipNumber: draft.microchipNumber.trim() || null,
      colour: draft.colour.trim() || null,
      status: draft.status,
      notes: draft.notes.trim() || null,
    };
  }

  private fail(action: string, failure: HttpErrorResponse): void {
    this.busy.set(false);
    const detail = failure.error?.error;
    this.errorMessage.set(detail ? `Unable to ${action} this pet: ${detail}.` : `Unable to ${action} this pet. Please try again.`);
  }

  private sortPets(pets: Pet[]): Pet[] {
    const direction = this.sortDirection() === 'asc' ? 1 : -1;
    const key = this.sortKey();
    const text = (value: string | null | undefined) => (value ?? '').toLowerCase();

    return [...pets].sort((a, b) => {
      let result = 0;
      if (key === 'name') result = text(a.name).localeCompare(text(b.name));
      else if (key === 'species') result = text(a.species).localeCompare(text(b.species));
      else if (key === 'owner') result = text(a.ownerName).localeCompare(text(b.ownerName));
      else if (key === 'age') result = (a.age ?? -1) - (b.age ?? -1);
      return result !== 0 ? result * direction : (a.id ?? 0) - (b.id ?? 0);
    });
  }
}
