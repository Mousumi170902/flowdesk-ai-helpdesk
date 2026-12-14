import { HttpClient } from '@angular/common/http';
import { computed, inject, Injectable, signal } from '@angular/core';
import { Router } from '@angular/router';
import { catchError, finalize, firstValueFrom, map, Observable, of, shareReplay, tap } from 'rxjs';
import type { Role, Session, User } from './models';

/** Sent on every request that uses the refresh cookie; the API rejects those without it (CSRF guard). */
export const CLIENT_HEADER = { 'x-flowdesk-client': 'web' };

/**
 * Holds the signed-in user. The access token lives only in memory (never in
 * localStorage, where any injected script could read it); the long-lived
 * refresh token is an httpOnly cookie the browser sends to /api/auth only.
 */
@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);

  readonly user = signal<User | null>(null);
  /** Changes only on sign-in/out, not when a token refresh re-sets the same user. */
  readonly userId = computed(() => this.user()?.id ?? null);
  readonly role = computed<Role | null>(() => this.user()?.role ?? null);
  readonly isStaff = computed(() => ['admin', 'manager', 'agent'].includes(this.role() ?? ''));
  readonly isManager = computed(() => this.role() === 'admin' || this.role() === 'manager');

  private token: string | null = null;
  private refreshing: Observable<string> | null = null;

  get accessToken(): string | null {
    return this.token;
  }

  login(email: string, password: string) {
    return this.http.post<Session>('/api/auth/login', { email, password }).pipe(tap((s) => this.setSession(s)));
  }

  register(name: string, email: string, password: string) {
    return this.http.post<Session>('/api/auth/register', { name, email, password }).pipe(tap((s) => this.setSession(s)));
  }

  /**
   * Gets a fresh access token with the refresh cookie. Concurrent callers
   * share one request, because the server rotates the cookie on every use and
   * would treat a second, parallel use of the old one as token theft.
   */
  refresh(): Observable<string> {
    this.refreshing ??= this.http.post<Session>('/api/auth/refresh', {}, { headers: CLIENT_HEADER }).pipe(
      tap((s) => this.setSession(s)),
      map((s) => s.accessToken),
      finalize(() => (this.refreshing = null)),
      shareReplay(1),
    );
    return this.refreshing;
  }

  /** Restores the session on page load, if the refresh cookie is still valid. */
  restore(): Promise<unknown> {
    return firstValueFrom(this.refresh().pipe(catchError(() => of(null))));
  }

  logout() {
    this.http
      .post('/api/auth/logout', {}, { headers: CLIENT_HEADER })
      .pipe(catchError(() => of(null)))
      .subscribe(() => this.clear('/login'));
  }

  /** Called when the session cannot be renewed: back to the sign-in page, keeping the current URL. */
  expire() {
    const returnUrl = this.router.url;
    this.clear();
    void this.router.navigate(['/login'], { queryParams: returnUrl && returnUrl !== '/' ? { returnUrl } : {} });
  }

  private setSession(session: Session) {
    this.token = session.accessToken;
    this.user.set(session.user);
  }

  private clear(navigateTo?: string) {
    this.token = null;
    this.user.set(null);
    if (navigateTo) void this.router.navigateByUrl(navigateTo);
  }
}
