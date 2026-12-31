import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, provideRouter } from '@angular/router';
import { PetCarePage } from './pet-care-page';

describe('PetCarePage', () => {
  let fixture: ComponentFixture<PetCarePage>;
  let http: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [PetCarePage],
      providers: [
        provideRouter([]), provideHttpClient(), provideHttpClientTesting(),
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: { get: () => '7' } } } }
      ]
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(PetCarePage);
    fixture.detectChanges();

    http.expectOne('api/pets/7').flush({
      id: 7, name: 'Pixel', species: 'cat', ownerId: 1
    });
    http.expectOne('api/pets/7/records').flush([]);
    http.expectOne('api/pets/7/weights').flush([]);
    fixture.detectChanges();
  });

  afterEach(() => http.verify());

  it('loads the selected pet and empty care history', () => {
    expect(fixture.nativeElement.textContent).toContain('Pixel · Care records');
    expect(fixture.nativeElement.textContent).toContain('No care records have been added.');
    expect(fixture.nativeElement.textContent).toContain('No weight measurements have been added.');
    expect(fixture.nativeElement.textContent).toContain('not veterinary advice');
  });

  it('creates a care record from the form', () => {
    const title = fixture.nativeElement.querySelector('input[name="title"]') as HTMLInputElement;
    title.value = 'Annual vaccination';
    title.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    const form = fixture.nativeElement.querySelector('form') as HTMLFormElement;
    form.dispatchEvent(new Event('submit'));
    fixture.detectChanges();

    const create = http.expectOne('api/pets/7/records');
    expect(create.request.method).toBe('POST');
    expect(create.request.body).toMatchObject({
      kind: 'other', title: 'Annual vaccination', nextDueOn: null
    });
    create.flush({ id: 1 });
    http.expectOne('api/pets/7/records').flush([]);
    http.expectOne('api/pets/7/weights').flush([]);
    fixture.detectChanges();
  });

  it('rejects a future weight date before sending a request', () => {
    const date = fixture.nativeElement.querySelector('input[name="measuredOn"]') as HTMLInputElement;
    date.value = '2099-01-01';
    date.dispatchEvent(new Event('input'));
    const grams = fixture.nativeElement.querySelector('input[name="weightGrams"]') as HTMLInputElement;
    grams.value = '4000';
    grams.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    const forms = fixture.nativeElement.querySelectorAll('form');
    forms[1].dispatchEvent(new Event('submit'));
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Enter a valid date');
    http.expectNone('api/pets/7/weights');
  });
});
