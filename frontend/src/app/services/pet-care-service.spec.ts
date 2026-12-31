import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { PetCareService } from './pet-care-service';

describe('PetCareService', () => {
  let service: PetCareService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    service = TestBed.inject(PetCareService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('lists, creates, updates and deletes health records', () => {
    service.records(7).subscribe();
    const records = http.expectOne('api/pets/7/records');
    expect(records.request.method).toBe('GET');
    records.flush([]);

    const draft = {
      kind: 'vaccination' as const, title: 'Core', performedOn: '2025-01-01',
      nextDueOn: '2026-01-01', repeatEveryDays: null, providerId: null,
      batchOrDose: null, costCents: null, notes: null
    };
    service.createRecord(7, draft).subscribe();
    const create = http.expectOne('api/pets/7/records');
    expect(create.request.method).toBe('POST');
    expect(create.request.body).toEqual(draft);
    create.flush({ id: 1 });

    service.updateRecord(7, 1, draft).subscribe();
    const update = http.expectOne('api/pets/7/records/1');
    expect(update.request.method).toBe('PUT');
    update.flush({ id: 1 });

    service.deleteRecord(7, 1).subscribe();
    const deletion = http.expectOne('api/pets/7/records/1');
    expect(deletion.request.method).toBe('DELETE');
    deletion.flush(null);
  });

  it('lists, adds and deletes weight measurements', () => {
    service.weights(7).subscribe();
    const weights = http.expectOne('api/pets/7/weights');
    expect(weights.request.method).toBe('GET');
    weights.flush([]);

    service.addWeight(7, '2025-01-01', 4200).subscribe();
    const add = http.expectOne('api/pets/7/weights');
    expect(add.request.method).toBe('POST');
    expect(add.request.body).toEqual({ measuredOn: '2025-01-01', weightGrams: 4200 });
    add.flush({ id: 2 });

    service.deleteWeight(7, 2).subscribe();
    const deletion = http.expectOne('api/pets/7/weights/2');
    expect(deletion.request.method).toBe('DELETE');
    deletion.flush(null);
  });
});
