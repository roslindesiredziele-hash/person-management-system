import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting, HttpTestingController } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { PersonTab } from './person-tab';
import { PersonService } from '../../services/person-service';

const people = [
  { id: 1, name: 'Ada', surname: 'Lovelace', age: 36, pet: 'cat' },
  { id: 2, name: 'Grace', surname: 'Hopper', age: 85, pet: 'dog' },
];

describe('PersonTab', () => {
  let fixture: ComponentFixture<PersonTab>;
  let httpTesting: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [PersonTab],
      providers: [provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();

    httpTesting = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(PersonTab);
    fixture.detectChanges();
    httpTesting.expectOne('api/persons').flush(people);
    fixture.detectChanges();
  });

  afterEach(() => httpTesting.verify());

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

  it('edits a person and reloads the list after the API responds', () => {
    const edit = Array.from(fixture.nativeElement.querySelectorAll('button'))
      .find((button: Element) => button.textContent?.trim() === 'Edit') as HTMLButtonElement;
    edit.click();
    fixture.detectChanges();

    const name = fixture.nativeElement.querySelector('[aria-label="Edit name"]') as HTMLInputElement;
    name.value = 'Augusta';
    name.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    const save = Array.from(fixture.nativeElement.querySelectorAll('button'))
      .find((button: Element) => button.textContent?.trim() === 'Save') as HTMLButtonElement;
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
    const edit = Array.from(fixture.nativeElement.querySelectorAll('button'))
      .find((button: Element) => button.textContent?.trim() === 'Edit') as HTMLButtonElement;
    edit.click();
    fixture.detectChanges();

    const age = fixture.nativeElement.querySelector('[aria-label="Edit age"]') as HTMLInputElement;
    age.value = '-1';
    age.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    const save = Array.from(fixture.nativeElement.querySelectorAll('button'))
      .find((button: Element) => button.textContent?.trim() === 'Save') as HTMLButtonElement;
    save.click();
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('age must be a non-negative integer');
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
    const next = Array.from(fixture.nativeElement.querySelectorAll('button'))
      .find((button: Element) => button.textContent?.trim() === 'Next') as HTMLButtonElement;
    next.click();
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('Page 2 of 2');
    const rows = fixture.nativeElement.querySelectorAll('tbody tr');
    expect(rows.length).toBe(1);
    expect(rows[0].textContent).toContain('Person11');
  });
});
