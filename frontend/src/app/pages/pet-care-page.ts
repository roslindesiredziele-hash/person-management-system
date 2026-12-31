import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { Pet } from '../models/pet_model-Front';
import {
  HealthRecord, HealthRecordDraft, HealthRecordKind, PetCareService, WeightEntry
} from '../services/pet-care-service';

type RecordDraft = HealthRecordDraft;

@Component({
  selector: 'app-pet-care-page',
  imports: [FormsModule, RouterLink],
  template: `
    <a routerLink="/pets">← Back to pets</a>
    @if (pet()) {
      <header class="page-head">
        <div>
          <h1>{{ pet()!.name }} · Care records</h1>
          <p>Keep a factual history entered by the owner. This is a record-keeping tool, not veterinary advice.</p>
        </div>
      </header>

      <section class="card" aria-labelledby="record-heading">
        <h2 id="record-heading">{{ editingId() === null ? 'Add care record' : 'Edit care record' }}</h2>
        <form (ngSubmit)="saveRecord()">
          <div class="form-grid">
            <label>Record type
              <select name="kind" [(ngModel)]="draft.kind">
                @for (kind of kinds; track kind) { <option [value]="kind">{{ kindLabel(kind) }}</option> }
              </select>
            </label>
            <label>Title
              <input name="title" maxlength="120" required [(ngModel)]="draft.title">
            </label>
            <label>Performed on
              <input name="performedOn" type="date" [max]="today" required [(ngModel)]="draft.performedOn">
            </label>
            <label>Next due date (optional)
              <input name="nextDueOn" type="date" [min]="draft.performedOn" [(ngModel)]="draft.nextDueOn">
            </label>
            <label>Repeat interval in days (optional)
              <input name="repeatEveryDays" type="number" min="1" max="36500" [(ngModel)]="draft.repeatEveryDays">
            </label>
            <label>Batch or dose (optional)
              <input name="batchOrDose" maxlength="120" [(ngModel)]="draft.batchOrDose">
            </label>
            <label>Cost in cents (optional)
              <input name="costCents" type="number" min="0" max="1000000000" [(ngModel)]="draft.costCents">
            </label>
            <label class="wide">Notes (optional)
              <textarea name="notes" maxlength="2000" rows="3" [(ngModel)]="draft.notes"></textarea>
            </label>
          </div>
          <div class="row-actions">
            <button type="submit" [disabled]="busy()">{{ editingId() === null ? 'Save record' : 'Update record' }}</button>
            @if (editingId() !== null) { <button type="button" (click)="cancelEdit()">Cancel</button> }
          </div>
        </form>
      </section>

      <section class="card" aria-labelledby="history-heading">
        <h2 id="history-heading">Care history</h2>
        @if (records().length === 0) { <p>No care records have been added.</p> }
        @for (record of records(); track record.id) {
          <article class="record-row">
            <div>
              <strong>{{ record.title }}</strong>
              <span>{{ kindLabel(record.kind) }} · {{ record.performedOn }}</span>
              @if (record.nextDueOn) { <span>Next due: {{ record.nextDueOn }}</span> }
              @if (record.batchOrDose) { <span>Batch / dose: {{ record.batchOrDose }}</span> }
              @if (record.notes) { <p>{{ record.notes }}</p> }
            </div>
            <div class="row-actions">
              <button type="button" (click)="editRecord(record)">Edit</button>
              <button type="button" class="danger" (click)="deleteRecord(record)">Delete</button>
            </div>
          </article>
        }
      </section>

      <section class="card" aria-labelledby="weight-heading">
        <h2 id="weight-heading">Weight history</h2>
        <form (ngSubmit)="addWeight()" class="form-grid">
          <label>Measured on
            <input name="measuredOn" type="date" [max]="today" required [(ngModel)]="weightDate">
          </label>
          <label>Weight (grams)
            <input name="weightGrams" type="number" min="1" max="1000000000" step="1" required [(ngModel)]="weightGrams">
          </label>
          <div><button type="submit" [disabled]="busy()">Add measurement</button></div>
        </form>
        @if (weights().length === 0) { <p>No weight measurements have been added.</p> }
        <ul>
          @for (weight of weights(); track weight.id) {
            <li>{{ weight.measuredOn }} — {{ (weight.weightGrams / 1000).toFixed(2) }} kg
              <button type="button" class="danger" (click)="deleteWeight(weight)">Delete</button>
            </li>
          }
        </ul>
      </section>
    } @else if (errorMessage()) {
      <p class="alert alert-error" role="alert">{{ errorMessage() }}</p>
    } @else {
      <p>Loading pet care records…</p>
    }
    @if (errorMessage() && pet()) { <p class="alert alert-error" role="alert">{{ errorMessage() }}</p> }
  `,
  styles: [`
    .record-row { display:flex; justify-content:space-between; gap:1rem; padding:1rem 0; border-bottom:1px solid var(--line); }
    .record-row > div:first-child { display:grid; gap:.25rem; }
    .record-row span { color:var(--muted); font-size:.9rem; }
    .record-row p { margin:.25rem 0; white-space:pre-wrap; }
    @media (max-width:640px) { .record-row { flex-direction:column; } }
  `]
})
export class PetCarePage {
  private readonly route = inject(ActivatedRoute);
  private readonly http = inject(HttpClient);
  private readonly care = inject(PetCareService);

  protected readonly today = new Date().toISOString().slice(0, 10);
  protected readonly kinds: HealthRecordKind[] = [
    'vaccination', 'deworming', 'flea_tick', 'medication', 'vet_visit', 'surgery', 'test', 'other'
  ];
  protected readonly pet = signal<Pet | null>(null);
  protected readonly records = signal<HealthRecord[]>([]);
  protected readonly weights = signal<WeightEntry[]>([]);
  protected readonly editingId = signal<number | null>(null);
  protected readonly busy = signal(false);
  protected readonly errorMessage = signal('');
  protected draft: RecordDraft = this.blankRecord();
  protected weightDate = this.today;
  protected weightGrams: number | null = null;
  private petId = 0;

  constructor() {
    this.petId = Number(this.route.snapshot.paramMap.get('id'));
    if (!Number.isSafeInteger(this.petId) || this.petId <= 0) {
      this.errorMessage.set('Invalid pet identifier.');
      return;
    }
    this.http.get<Pet>(`api/pets/${this.petId}`).subscribe({
      next: pet => { this.pet.set(pet); this.load(); },
      error: () => this.errorMessage.set('Pet not found or unavailable.')
    });
  }

  protected kindLabel(kind: HealthRecordKind): string {
    return kind.replace('_', ' ').replace(/\b\w/g, letter => letter.toUpperCase());
  }

  protected saveRecord(): void {
    if (!this.draft.title.trim() || !this.draft.performedOn ||
        this.draft.performedOn > this.today ||
        (this.draft.nextDueOn !== null && this.draft.nextDueOn < this.draft.performedOn)) {
      this.errorMessage.set('Check the title and dates. The performed date cannot be in the future.');
      return;
    }
    this.busy.set(true);
    this.errorMessage.set('');
    const id = this.editingId();
    const operation = id === null
      ? this.care.createRecord(this.petId, this.draft)
      : this.care.updateRecord(this.petId, id, this.draft);
    operation.subscribe({
      next: () => { this.busy.set(false); this.cancelEdit(); this.load(); },
      error: failure => this.fail(failure, 'Unable to save the care record.')
    });
  }

  protected editRecord(record: HealthRecord): void {
    this.editingId.set(record.id);
    this.draft = {
      kind: record.kind, title: record.title, performedOn: record.performedOn,
      nextDueOn: record.nextDueOn, repeatEveryDays: record.repeatEveryDays,
      providerId: record.providerId, batchOrDose: record.batchOrDose,
      costCents: record.costCents, notes: record.notes
    };
  }

  protected cancelEdit(): void {
    this.editingId.set(null);
    this.draft = this.blankRecord();
  }

  protected deleteRecord(record: HealthRecord): void {
    this.care.deleteRecord(this.petId, record.id).subscribe({
      next: () => this.load(),
      error: failure => this.fail(failure, 'Unable to delete the care record.')
    });
  }

  protected addWeight(): void {
    if (!this.weightDate || this.weightDate > this.today || !Number.isSafeInteger(this.weightGrams) ||
        this.weightGrams === null || this.weightGrams < 1 || this.weightGrams > 1_000_000_000) {
      this.errorMessage.set('Enter a valid date and a positive whole-number weight in grams.');
      return;
    }
    this.care.addWeight(this.petId, this.weightDate, this.weightGrams).subscribe({
      next: () => { this.weightGrams = null; this.load(); },
      error: failure => this.fail(failure, 'Unable to add the weight measurement.')
    });
  }

  protected deleteWeight(weight: WeightEntry): void {
    this.care.deleteWeight(this.petId, weight.id).subscribe({
      next: () => this.load(),
      error: failure => this.fail(failure, 'Unable to delete the weight measurement.')
    });
  }

  private blankRecord(): RecordDraft {
    return {
      kind: 'other', title: '', performedOn: this.today, nextDueOn: null,
      repeatEveryDays: null, providerId: null, batchOrDose: null,
      costCents: null, notes: null
    };
  }

  private load(): void {
    this.care.records(this.petId).subscribe({
      next: rows => this.records.set(rows),
      error: failure => this.fail(failure, 'Unable to load care records.')
    });
    this.care.weights(this.petId).subscribe({
      next: rows => this.weights.set(rows),
      error: failure => this.fail(failure, 'Unable to load weight history.')
    });
  }

  private fail(failure: HttpErrorResponse, fallback: string): void {
    this.busy.set(false);
    this.errorMessage.set(failure.error?.error ?? fallback);
  }
}
