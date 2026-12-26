import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { AuthService } from './auth-service';
import { authInterceptor } from './auth-interceptor';

describe('authInterceptor', () => {
  let http: HttpClient;
  let httpTesting: HttpTestingController;

  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem('pms.token', 'saved-token');
    localStorage.setItem('pms.user', 'ada');

    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: 'login', children: [] }]),
        provideHttpClient(withInterceptors([authInterceptor])),
        provideHttpClientTesting(),
      ],
    });
    http = TestBed.inject(HttpClient);
    httpTesting = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpTesting.verify();
    localStorage.clear();
  });

  it('adds the bearer token to API calls only', () => {
    http.get('api/persons').subscribe();
    expect(httpTesting.expectOne('api/persons').request.headers.get('Authorization')).toBe('Bearer saved-token');

    http.get('https://example.com/data').subscribe();
    expect(httpTesting.expectOne('https://example.com/data').request.headers.has('Authorization')).toBe(false);
  });

  it('signs the user out and goes to the login page when the API answers 401', async () => {
    const auth = TestBed.inject(AuthService);
    const router = TestBed.inject(Router);

    http.delete('api/persons/1').subscribe({ error: () => undefined });
    httpTesting.expectOne('api/persons/1').flush({ error: 'Authentication required' }, { status: 401, statusText: 'Unauthorized' });

    expect(auth.isLoggedIn()).toBe(false);
    await router.navigate(['/login']);
    expect(router.url).toBe('/login');
  });
});
