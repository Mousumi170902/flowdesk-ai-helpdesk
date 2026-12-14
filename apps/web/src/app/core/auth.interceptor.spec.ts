import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { authInterceptor } from './auth.interceptor';
import { AuthService } from './auth.service';
import type { Session } from './models';

const session = (accessToken: string): Session =>
  ({ accessToken, user: { id: 'u1', name: 'Rohan Verma', email: 'agent@flowdesk.dev', role: 'agent' } }) as Session;
const unauthorized = { status: 401, statusText: 'Unauthorized' };

describe('authInterceptor', () => {
  let http: HttpClient;
  let backend: HttpTestingController;
  let auth: AuthService;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(withInterceptors([authInterceptor])), provideHttpClientTesting(), provideRouter([])],
    });
    http = TestBed.inject(HttpClient);
    backend = TestBed.inject(HttpTestingController);
    auth = TestBed.inject(AuthService);
    auth.login('agent@flowdesk.dev', 'secret').subscribe();
    backend.expectOne('/api/auth/login').flush(session('old'));
  });

  afterEach(() => backend.verify());

  it('refreshes once for parallel 401s and retries each call with the new token', () => {
    const results: unknown[] = [];
    http.get('/api/tickets').subscribe((r) => results.push(r));
    http.get('/api/notifications').subscribe((r) => results.push(r));

    for (const url of ['/api/tickets', '/api/notifications']) {
      const first = backend.expectOne(url);
      expect(first.request.headers.get('Authorization')).toBe('Bearer old');
      first.flush(null, unauthorized);
    }

    // The server rotates the refresh cookie, so a second parallel refresh would look like token theft.
    const refresh = backend.expectOne('/api/auth/refresh');
    expect(refresh.request.headers.get('x-flowdesk-client')).toBe('web');
    refresh.flush(session('new'));

    for (const url of ['/api/tickets', '/api/notifications']) {
      const retry = backend.expectOne(url);
      expect(retry.request.headers.get('Authorization')).toBe('Bearer new');
      retry.flush({ ok: url });
    }
    expect(results).toHaveLength(2);
  });

  it('signs the user out when the refresh itself is rejected', () => {
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    http.get('/api/tickets').subscribe({ error: () => undefined });

    backend.expectOne('/api/tickets').flush(null, unauthorized);
    backend.expectOne('/api/auth/refresh').flush(null, unauthorized);

    expect(auth.user()).toBeNull();
    expect(auth.accessToken).toBeNull();
    expect(navigate).toHaveBeenCalledWith(['/login'], expect.anything());
  });

  it('keeps the session when only the retried call fails', () => {
    let status = 0;
    http.get('/api/tickets/42').subscribe({ error: (e: { status: number }) => (status = e.status) });

    backend.expectOne('/api/tickets/42').flush(null, unauthorized);
    backend.expectOne('/api/auth/refresh').flush(session('new'));
    backend.expectOne('/api/tickets/42').flush(null, { status: 404, statusText: 'Not Found' });

    expect(status).toBe(404);
    expect(auth.user()?.id).toBe('u1');
  });
});
