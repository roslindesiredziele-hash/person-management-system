import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { AuthService } from './auth-service';

describe('AuthService', () => {
  let httpTesting: HttpTestingController;

  function setUp(): AuthService {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    httpTesting = TestBed.inject(HttpTestingController);
    return TestBed.inject(AuthService);
  }

  beforeEach(() => localStorage.clear());

  afterEach(() => {
    httpTesting.verify();
    localStorage.clear();
  });

  it('stores the token after logging in and clears it on logout', () => {
    const auth = setUp();
    expect(auth.isLoggedIn()).toBe(false);

    auth.login('ada', 'secret-password').subscribe();
    const request = httpTesting.expectOne('api/auth/login');
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({ username: 'ada', password: 'secret-password' });
    request.flush({ token: 'abc', user: { id: 1, username: 'ada' } });

    expect(auth.isLoggedIn()).toBe(true);
    expect(auth.username()).toBe('ada');
    expect(localStorage.getItem('pms.token')).toBe('abc');

    auth.logout();
    expect(auth.isLoggedIn()).toBe(false);
    expect(localStorage.getItem('pms.token')).toBeNull();
  });

  it('registers a user and starts a session', () => {
    const auth = setUp();
    auth.register('grace', 'another-password').subscribe();
    httpTesting.expectOne('api/auth/register').flush({ token: 'xyz', user: { id: 2, username: 'grace' } });
    expect(auth.username()).toBe('grace');
  });

  it('restores a saved session', () => {
    localStorage.setItem('pms.token', 'saved');
    localStorage.setItem('pms.user', 'linus');
    const auth = setUp();
    expect(auth.isLoggedIn()).toBe(true);
    expect(auth.username()).toBe('linus');
  });
});
