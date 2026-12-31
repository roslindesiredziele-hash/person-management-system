import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting, HttpTestingController } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { PersonForm } from './person-form';

describe('PersonForm', () => {
  let fixture: ComponentFixture<PersonForm>;
  let httpTesting: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [PersonForm],
      providers: [provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();

    httpTesting = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(PersonForm);
    fixture.detectChanges();
  });

  afterEach(() => httpTesting.verify());

  it('requires a non-blank name and surname before submission', () => {
    expect(fixture.nativeElement.querySelector('button[type="submit"]').disabled).toBe(true);
  });

  it('rejects ages outside the safe integer range', () => {
    const age = fixture.nativeElement.querySelector('#ag') as HTMLInputElement;
    age.value = '9007199254740992';
    age.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    expect((fixture.nativeElement.querySelector('button[type="submit"]') as HTMLButtonElement).disabled).toBe(true);
  });

  it('submits valid trimmed values and resets the form after success', () => {
    const name = fixture.nativeElement.querySelector('#im') as HTMLInputElement;
    const surname = fixture.nativeElement.querySelector('#naz') as HTMLInputElement;
    const age = fixture.nativeElement.querySelector('#ag') as HTMLInputElement;

    name.value = '  Ada ';
    name.dispatchEvent(new Event('input'));
    surname.value = ' Lovelace ';
    surname.dispatchEvent(new Event('input'));
    age.value = '27';
    age.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    const button = fixture.nativeElement.querySelector('button[type="submit"]') as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    button.click();

    const request = httpTesting.expectOne('api/persons');
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({
      name: 'Ada', surname: 'Lovelace', age: 27,
      contactRole: 'owner', phone: null, email: null
    });
    request.flush({ id: 1, name: 'Ada', surname: 'Lovelace', age: 27 });
    httpTesting.expectOne('api/persons').flush([{ id: 1, name: 'Ada', surname: 'Lovelace', age: 27 }]);

    fixture.detectChanges();
    expect((fixture.nativeElement.querySelector('#im') as HTMLInputElement).value).toBe('');
    expect(button.disabled).toBe(true);
  });
});
