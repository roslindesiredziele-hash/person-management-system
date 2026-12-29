import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { App } from './app';
import { routes } from './app.routes';
import { AuthService } from './services/auth-service';

describe('App', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [App],
      providers: [provideRouter(routes), provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();
  });

  afterEach(() => TestBed.inject(HttpTestingController).verify());

  it('shows the application name, navigation and a sign-in link for guests', () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();

    const root = fixture.nativeElement as HTMLElement;
    expect(root.textContent).toContain('Person Management System');
    expect(root.querySelector('nav[aria-label="Main"]')?.textContent).toContain('Pets');
    expect(root.textContent).toContain('Sign in');
    expect(root.textContent).not.toContain('Sign out');
  });

  it('shows the signed-in user and a sign-out button', () => {
    const auth = TestBed.inject(AuthService);
    auth.login('ada', 'test-password').subscribe();
    TestBed.inject(HttpTestingController).expectOne('api/auth/login')
      .flush({ user: { id: 1, username: 'ada', role: 'user' } });

    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();

    const root = fixture.nativeElement as HTMLElement;
    expect(root.textContent).toContain('ada');
    expect(root.textContent).toContain('Sign out');
  });
});
