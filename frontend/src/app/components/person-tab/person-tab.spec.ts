import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting, HttpTestingController } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { PersonTab } from './person-tab';
import { PersonService } from '../../services/person-service';
import { AuthService } from '../../services/auth-service';

const people = [
  { id: 1, name: 'Ada', surname: 'Lovelace', age: 36, pet: 'cat' },
  { id: 2, name: 'Grace', surname: 'Hopper', age: 85, pet: 'dog' },
];

function findButton(fixture: ComponentFixture<PersonTab>, label: string): HTMLButtonElement {
  const buttons = fixture.nativeElement.querySelectorAll('button') as NodeListOf<HTMLButtonElement>;
  const match = Array.from(buttons).find(button => button.textContent?.trim() === label);
  if (!match) throw new Error(`Button not found: ${label}`);
  return match;
}

function setValue(fixture: ComponentFixture<PersonTab>, selector: string, value: string, eventName = 'input'): void {
  const field = fixture.nativeElement.querySelector(selector) as HTMLInputElement | HTMLSelectElement;
  field.value = value;
  field.dispatchEvent(new Event(eventName));
  fixture.detectChanges();
}

async function createTab(loggedIn: boolean) {
  await TestBed.configureTestingModule({
    imports: [PersonTab],
    providers: [provideHttpClient(), provideHttpClientTesting()],
  }).compileComponents();

  const httpTesting = TestBed.inject(HttpTestingController);
  if (loggedIn) {
    TestBed.inject(AuthService).login('tester', 'test-password').subscribe();
    httpTesting.expectOne('api/auth/login').flush({ user: { id: 1, username: 'tester', role: 'user' } });
  }
  const fixture = TestBed.createComponent(PersonTab);
  fixture.detectChanges();
  httpTesting.expectOne('api/persons').flush(people);
  fixture.detectChanges();
  return { fixture, httpTesting };
}

describe('PersonTab', () => {
  let fixture: ComponentFixture<PersonTab>;
  let httpTesting: HttpTestingController;

  beforeEach(async () => {
    ({ fixture, httpTesting } = await createTab(true));
  });

  afterEach(() => {
    httpTesting.verify();
  });

  it('renders the people returned by the API', () => {
    expect(fixture.nativeElement.textContent).toContain('Ada');
    expect(fixture.nativeElement.textContent).toContain('Grace');
  });

  it('filters the list when the search field changes', () => {
    const search = fixture.nativeElement.querySelector('#people-search') as HTMLInputElement;
    search.value = 'ada';
    search.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('Ada');
    expect(fixture.nativeElement.textContent).not.toContain('Grace');
  });

  it('filters by age range', () => {
    setValue(fixture, '#people-min-age', '50');
    expect(fixture.nativeElement.textContent).not.toContain('Ada');
    expect(fixture.nativeElement.textContent).toContain('Grace');

    setValue(fixture, '#people-max-age', '40');
    expect(fixture.nativeElement.textContent).toContain('No people found.');
  });

  it('filters by pet and resets all filters', () => {
    TestBed.inject(PersonService).loadPeople();
    httpTesting.expectOne('api/persons').flush([...people, { id: 3, name: 'Linus', surname: 'Torvalds', age: 55 }]);
    fixture.detectChanges();

    setValue(fixture, '#people-pet-filter', 'without', 'change');
    expect(fixture.nativeElement.textContent).toContain('Linus');
    expect(fixture.nativeElement.textContent).not.toContain('Ada');

    findButton(fixture, 'Reset').click();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Ada');
    expect(fixture.nativeElement.textContent).toContain('Linus');
  });

  it('sorts by age in descending order', () => {
    setValue(fixture, '#people-sort', 'age', 'change');
    setValue(fixture, '#people-order', 'desc', 'change');

    const rows = fixture.nativeElement.querySelectorAll('tbody tr');
    expect(rows[0].textContent).toContain('Grace');
    expect(rows[1].textContent).toContain('Ada');
  });

  it('edits a person and reloads the list after the API responds', () => {
    const edit = findButton(fixture, 'Edit');
    edit.click();
    fixture.detectChanges();

    const name = fixture.nativeElement.querySelector('[aria-label="Edit name"]') as HTMLInputElement;
    name.value = 'Augusta';
    name.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    const save = findButton(fixture, 'Save');
    save.click();

    const update = httpTesting.expectOne('api/persons/1');
    expect(update.request.method).toBe('PUT');
    expect(update.request.body.name).toBe('Augusta');
    update.flush({ ...people[0], name: 'Augusta' });

    httpTesting.expectOne('api/persons').flush([{ ...people[0], name: 'Augusta' }, people[1]]);
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Augusta');
    expect(fixture.nativeElement.textContent).not.toContain('Save');
  });

  it('rejects invalid edits without sending an API request', () => {
    const edit = findButton(fixture, 'Edit');
    edit.click();
    fixture.detectChanges();

    const age = fixture.nativeElement.querySelector('[aria-label="Edit age"]') as HTMLInputElement;
    age.value = '-1';
    age.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    const save = findButton(fixture, 'Save');
    save.click();
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('age must be a non-negative integer');
  });

  it('rejects unsafe integer ages without sending an API request', () => {
    findButton(fixture, 'Edit').click();
    fixture.detectChanges();

    const age = fixture.nativeElement.querySelector('[aria-label="Edit age"]') as HTMLInputElement;
    age.value = '9007199254740992';
    age.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    findButton(fixture, 'Save').click();
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('age must be a non-negative integer');
    httpTesting.expectNone('api/persons/1');
  });

  it('deletes a person and refreshes the list', () => {
    const deleteButton = fixture.nativeElement.querySelector('[aria-label="Delete Ada Lovelace"]') as HTMLButtonElement;
    deleteButton.click();

    const deletion = httpTesting.expectOne('api/persons/1');
    expect(deletion.request.method).toBe('DELETE');
    deletion.flush({ message: 'deleted' });

    httpTesting.expectOne('api/persons').flush([people[1]]);
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).not.toContain('Ada');
    expect(fixture.nativeElement.textContent).toContain('Grace');
  });

  it('paginates the people list', () => {
    const manyPeople = Array.from({ length: 11 }, (_, index) => ({
      id: index + 1,
      name: `Person${index + 1}`,
      surname: 'Example',
      age: 20,
    }));

    TestBed.inject(PersonService).loadPeople();
    httpTesting.expectOne('api/persons').flush(manyPeople);
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('Page 1 of 2');
    const next = findButton(fixture, 'Next');
    next.click();
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('Page 2 of 2');
    const rows = fixture.nativeElement.querySelectorAll('tbody tr');
    expect(rows.length).toBe(1);
    expect(rows[0].textContent).toContain('Person11');
  });
});

describe('PersonTab as a guest', () => {
  it('shows the list but no edit or delete controls', async () => {
    const { fixture, httpTesting } = await createTab(false);

    expect(fixture.nativeElement.textContent).toContain('Ada');
    expect(fixture.nativeElement.textContent).not.toContain('Actions');
    expect(fixture.nativeElement.querySelector('[aria-label="Delete Ada Lovelace"]')).toBeNull();

    httpTesting.verify();
  });
});
