import { inject } from '@angular/core';
import { Router, type CanActivateFn } from '@angular/router';
import { AuthService } from './auth.service';
import type { Role } from './models';

/** Signed-in users only; others go to /login and come back afterwards. */
export const authGuard: CanActivateFn = (_route, state) => {
  const auth = inject(AuthService);
  return auth.user() ? true : inject(Router).createUrlTree(['/login'], { queryParams: { returnUrl: state.url } });
};

/** The sign-in pages make no sense once signed in. */
export const guestGuard: CanActivateFn = () => (inject(AuthService).user() ? inject(Router).createUrlTree(['/dashboard']) : true);

/** Hides pages from roles that cannot use them. The API enforces the same rules. */
export const roleGuard =
  (...roles: Role[]): CanActivateFn =>
  () => {
    const role = inject(AuthService).role();
    return role && roles.includes(role) ? true : inject(Router).createUrlTree(['/dashboard']);
  };
