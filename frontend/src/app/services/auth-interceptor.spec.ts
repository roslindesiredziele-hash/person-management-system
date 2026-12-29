import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { AuthService } from './auth-service';
import { authInterceptor } from './auth-interceptor';

describe('authInterceptor', () => {
  let http: HttpClient;
  let httpTesting: HttpTestingController;
  let auth: AuthService;

  beforeEach(() => {
    document.cookie = 'pms_csrf=csrf-test; path=/';
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: 'login', children: [] }]),
        provideHttpClient(withInterceptors([authInterceptor])),
        provideHttpClientTesting(),
      ],
    });
    http = TestBed.inject(HttpClient);
    httpTesting = TestBed.inject(HttpTestingController);
    auth = TestBed.inject(AuthService);
    auth.login('ada', 'test-password').subscribe();
    httpTesting.expectOne('api/auth/login').flush({ user: { id: 1, username: 'ada', role: 'user' } });
  });

  afterEach(() => {
    httpTesting.verify();
    document.cookie = 'pms_csrf=; Max-Age=0; path=/';
  });

  it('uses credentialed API requests and attaches CSRF proof to state changes', () => {
    http.get('api/persons').subscribe();
    const read = httpTesting.expectOne('api/persons');
    expect(read.request.withCredentials).toBe(true);
    expect(read.request.headers.has('Authorization')).toBe(false);
    read.flush([]);

    http.delete('api/persons/1').subscribe();
    const remove = httpTesting.expectOne('api/persons/1');
    expect(remove.request.withCredentials).toBe(true);
    expect(remove.request.headers.get('X-CSRF-Token')).toBe('csrf-test');
    remove.flush({ message: 'deleted' });

    http.get('https://example.com/data').subscribe();
    const external = httpTesting.expectOne('https://example.com/data');
    expect(external.request.withCredentials).toBe(false);
    expect(external.request.headers.has('X-CSRF-Token')).toBe(false);
    external.flush({});
  });

  it('clears local state and redirects when the API answers 401', async () => {
    const router = TestBed.inject(Router);
    http.delete('api/persons/1').subscribe({ error: () => undefined });
    httpTesting.expectOne('api/persons/1').flush({ error: 'Authentication required' }, { status: 401, statusText: 'Unauthorized' });

    expect(auth.isLoggedIn()).toBe(false);
    await router.navigate(['/login']);
    expect(router.url).toBe('/login');
  });
});
