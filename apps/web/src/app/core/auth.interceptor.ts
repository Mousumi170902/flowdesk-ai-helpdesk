import { HttpErrorResponse, type HttpInterceptorFn, type HttpRequest } from '@angular/common/http';
import { inject } from '@angular/core';
import { catchError, switchMap, throwError } from 'rxjs';
import { AuthService } from './auth.service';

const withToken = (req: HttpRequest<unknown>, token: string | null) =>
  token ? req.clone({ setHeaders: { Authorization: `Bearer ${token}` } }) : req;

/**
 * Adds the access token to API calls. When the API answers 401 (token expired),
 * it refreshes once and retries the original request, so a 15-minute token
 * never interrupts the user. If the refresh fails too, the user is signed out.
 */
export const authInterceptor: HttpInterceptorFn = (req, next) => {
  const auth = inject(AuthService);
  if (!req.url.startsWith('/api/') || req.url.startsWith('/api/auth/')) return next(req);

  return next(withToken(req, auth.accessToken)).pipe(
    catchError((error: unknown) => {
      if (!(error instanceof HttpErrorResponse) || error.status !== 401 || !auth.user()) {
        return throwError(() => error);
      }
      return auth.refresh().pipe(
        switchMap((token) => next(withToken(req, token))),
        catchError((refreshError: unknown) => {
          // Only a failed refresh ends the session; an error from the retried call is passed on.
          if (refreshError instanceof HttpErrorResponse && refreshError.url?.includes('/api/auth/refresh')) auth.expire();
          return throwError(() => refreshError);
        }),
      );
    }),
  );
};
