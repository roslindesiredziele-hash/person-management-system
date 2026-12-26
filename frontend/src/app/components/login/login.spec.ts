import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { Login } from './login';

describe('Login', () => {
  let fixture: ComponentFixture<Login>;
  let httpTesting: HttpTestingController;
  let router: Router;

  function type(selector: string, value: string): void {
    const input = fixture.nativeElement.querySelector(selector) as HTMLInputElement;
    input.value = value;
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  }

  function submit(): void {
    (fixture.nativeElement.querySelector('button[type="submit"]') as HTMLButtonElement).click();
    fixture.detectChanges();
  }

  beforeEach(async () => {
    localStorage.clear();
    await TestBed.configureTestingModule({
      imports: [Login],
      providers: [provideRouter([{ path: 'people', children: [] }]), provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();

    httpTesting = TestBed.inject(HttpTestingController);
    router = TestBed.inject(Router);
    fixture = TestBed.createComponent(Login);
    fixture.detectChanges();
  });

  afterEach(() => {
    httpTesting.verify();
    localStorage.clear();
  });

  it('does not call the API when the fields are too short', () => {
    type('#login-username', 'ab');
    type('#login-password', 'short');
    submit();
    expect(fixture.nativeElement.textContent).toContain('at least 3 characters');
  });

  it('signs in and goes to the people page', async () => {
    const navigate = vi.spyOn(router, 'navigate');
    type('#login-username', 'ada');
    type('#login-password', 'long-enough-password');
    submit();

    const request = httpTesting.expectOne('api/auth/login');
    request.flush({ token: 'abc', user: { id: 1, username: 'ada' } });
    expect(navigate).toHaveBeenCalledWith(['/people']);
  });

  it('shows the error returned by the server', () => {
    type('#login-username', 'ada');
    type('#login-password', 'wrong-password-1');
    submit();

    httpTesting.expectOne('api/auth/login').flush({ error: 'Invalid username or password' }, { status: 401, statusText: 'Unauthorized' });
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Invalid username or password');
  });

  it('switches to registration', () => {
    const buttons = Array.from(fixture.nativeElement.querySelectorAll('.mode-switch button')) as HTMLButtonElement[];
    buttons.find(button => button.textContent?.trim() === 'Register')!.click();
    fixture.detectChanges();

    type('#login-username', 'grace');
    type('#login-password', 'another-password');
    submit();
    expect(httpTesting.expectOne('api/auth/register').request.method).toBe('POST');
  });
});
