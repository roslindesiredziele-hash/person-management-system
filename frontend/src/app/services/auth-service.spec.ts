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

  afterEach(() => httpTesting.verify());

  it('starts a cookie session after login and revokes it on logout', () => {
    const auth = setUp();
    expect(auth.isLoggedIn()).toBe(false);

    auth.login('ada', 'secret-password').subscribe();
    const login = httpTesting.expectOne('api/auth/login');
    expect(login.request.method).toBe('POST');
    expect(login.request.withCredentials).toBe(true);
    expect(login.request.body).toEqual({ username: 'ada', password: 'secret-password' });
    login.flush({ user: { id: 1, username: 'ada', role: 'user' } });

    expect(auth.isLoggedIn()).toBe(true);
    expect(auth.username()).toBe('ada');

    auth.logout();
    const logout = httpTesting.expectOne('api/auth/logout');
    expect(logout.request.method).toBe('POST');
    logout.flush(null, { status: 204, statusText: 'No Content' });
    expect(auth.isLoggedIn()).toBe(false);
  });

  it('keeps the session state when server-side logout fails', () => {
    const auth = setUp();
    auth.login('ada', 'secret-password').subscribe();
    httpTesting.expectOne('api/auth/login').flush({ user: { id: 1, username: 'ada', role: 'user' } });
    auth.logout();
    httpTesting.expectOne('api/auth/logout').flush({}, { status: 503, statusText: 'Service Unavailable' });
    expect(auth.isLoggedIn()).toBe(true);
  });

  it('registers a user and starts a cookie session', () => {
    const auth = setUp();
    auth.register('grace', 'another-password').subscribe();
    httpTesting.expectOne('api/auth/register').flush({ user: { id: 2, username: 'grace', role: 'user' } });
    expect(auth.username()).toBe('grace');
  });

  it('restores a session from the HttpOnly cookie', () => {
    const auth = setUp();
    auth.restoreSession().subscribe();
    const restore = httpTesting.expectOne('api/auth/me');
    expect(restore.request.withCredentials).toBe(true);
    restore.flush({ id: 3, username: 'linus', role: 'user' });
    expect(auth.isLoggedIn()).toBe(true);
    expect(auth.username()).toBe('linus');
  });

  it('clears local state when session restoration fails', () => {
    const auth = setUp();
    auth.restoreSession().subscribe();
    httpTesting.expectOne('api/auth/me').flush({}, { status: 401, statusText: 'Unauthorized' });
    expect(auth.isLoggedIn()).toBe(false);
  });
});
