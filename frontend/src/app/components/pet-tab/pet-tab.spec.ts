import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { PetTab } from './pet-tab';
import { AuthService } from '../../services/auth-service';

const people = [
  { id: 1, name: 'Ada', surname: 'Lovelace', age: 36 },
  { id: 2, name: 'Grace', surname: 'Hopper', age: 85 },
];

const pets = [
  { id: 1, name: 'Rex', species: 'Dog', breed: 'Labrador', age: 3, ownerId: 2, ownerName: 'Grace Hopper' },
  { id: 2, name: 'Tom', species: 'cat', breed: null, age: 9, ownerId: 1, ownerName: 'Ada Lovelace' },
];

function findButton(fixture: ComponentFixture<PetTab>, label: string): HTMLButtonElement {
  const buttons = Array.from(fixture.nativeElement.querySelectorAll('button')) as HTMLButtonElement[];
  const match = buttons.find(button => button.textContent?.trim() === label);
  if (!match) throw new Error(`Button not found: ${label}`);
  return match;
}

async function createTab(loggedIn: boolean) {
  await TestBed.configureTestingModule({
    imports: [PetTab],
    providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
  }).compileComponents();

  const httpTesting = TestBed.inject(HttpTestingController);
  if (loggedIn) {
    TestBed.inject(AuthService).login('tester', 'test-password').subscribe();
    httpTesting.expectOne('api/auth/login').flush({ user: { id: 1, username: 'tester', role: 'user' } });
  }
  const fixture = TestBed.createComponent(PetTab);
  fixture.detectChanges();
  httpTesting.expectOne('api/pets').flush(pets);
  httpTesting.expectOne('api/persons').flush(people);
  fixture.detectChanges();
  return { fixture, httpTesting };
}

describe('PetTab', () => {
  let fixture: ComponentFixture<PetTab>;
  let httpTesting: HttpTestingController;

  beforeEach(async () => {
    ({ fixture, httpTesting } = await createTab(true));
  });

  afterEach(() => {
    httpTesting.verify();
  });

  it('lists the pets with their owners', () => {
    const text = fixture.nativeElement.textContent;
    expect(text).toContain('Rex');
    expect(text).toContain('Grace Hopper');
    expect(text).toContain('Tom');
  });

  it('filters by species regardless of case and by search text', () => {
    const species = fixture.nativeElement.querySelector('#pet-species-filter') as HTMLSelectElement;
    species.value = 'Dog';
    species.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Rex');
    expect(fixture.nativeElement.textContent).not.toContain('Tom');

    const search = fixture.nativeElement.querySelector('#pet-search') as HTMLInputElement;
    search.value = 'zzz';
    search.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('No pets found.');
  });

  it('adds a pet for the chosen owner', () => {
    const type = (selector: string, value: string) => {
      const input = fixture.nativeElement.querySelector(selector) as HTMLInputElement;
      input.value = value;
      input.dispatchEvent(new Event('input'));
    };
    type('#pet-name', 'Rio');
    type('#pet-species', 'parrot');
    const owner = fixture.nativeElement.querySelector('#pet-owner') as HTMLSelectElement;
    owner.selectedIndex = 1;
    owner.dispatchEvent(new Event('change'));
    fixture.detectChanges();

    findButton(fixture, 'Add pet').click();

    const create = httpTesting.expectOne('api/pets');
    expect(create.request.method).toBe('POST');
    expect(create.request.body).toEqual({
      name: 'Rio', species: 'parrot', breed: null, age: null, ownerId: 1,
      birthDate: null, birthDateEstimated: false, sex: null, neutered: null,
      microchipNumber: null, colour: null, status: 'active', notes: null
    });
    create.flush({ id: 3, name: 'Rio', species: 'parrot', ownerId: 1, ownerName: 'Ada Lovelace' });
    httpTesting.expectOne('api/pets').flush([...pets, { id: 3, name: 'Rio', species: 'parrot', ownerId: 1, ownerName: 'Ada Lovelace' }]);
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Rio');
  });

  it('asks for an owner before sending anything', () => {
    const name = fixture.nativeElement.querySelector('#pet-name') as HTMLInputElement;
    name.value = 'Rio';
    name.dispatchEvent(new Event('input'));
    const species = fixture.nativeElement.querySelector('#pet-species') as HTMLInputElement;
    species.value = 'parrot';
    species.dispatchEvent(new Event('input'));

    findButton(fixture, 'Add pet').click();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Choose an owner.');
  });

  it('deletes a pet and reloads the list', () => {
    (fixture.nativeElement.querySelector('[aria-label="Delete Rex"]') as HTMLButtonElement).click();
    const deletion = httpTesting.expectOne('api/pets/1');
    expect(deletion.request.method).toBe('DELETE');
    deletion.flush({ message: 'deleted' });
    httpTesting.expectOne('api/pets').flush([pets[1]]);
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).not.toContain('Rex');
  });
});

describe('PetTab as a guest', () => {
  it('shows pets without the add form or row actions', async () => {
    const { fixture, httpTesting } = await createTab(false);

    expect(fixture.nativeElement.textContent).toContain('Rex');
    expect(fixture.nativeElement.querySelector('#pet-name')).toBeNull();
    expect(fixture.nativeElement.querySelector('[aria-label="Delete Rex"]')).toBeNull();
    expect(fixture.nativeElement.textContent).toContain('browsing as a guest');

    httpTesting.verify();
  });
});
