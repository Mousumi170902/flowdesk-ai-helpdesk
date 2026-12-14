import { Component, inject, input, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { LoaderCircle, LucideAngularModule } from 'lucide-angular';
import { errorMessage } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { AuthLayout } from './auth-layout';

const DEMO_PASSWORD = 'Demo@1234';
const DEMO_ACCOUNTS = [
  { role: 'Admin', email: 'admin@flowdesk.dev', hint: 'Users, reports, everything' },
  { role: 'Manager', email: 'manager@flowdesk.dev', hint: 'Approvals, insights, AI analyst' },
  { role: 'Agent', email: 'agent@flowdesk.dev', hint: 'Queue, SLAs, replies' },
  { role: 'Requester', email: 'customer@flowdesk.dev', hint: 'Raise and track tickets' },
];

@Component({
  selector: 'app-login-page',
  imports: [ReactiveFormsModule, RouterLink, LucideAngularModule, AuthLayout],
  template: `
    <app-auth-layout>
      <h2 class="text-2xl font-semibold tracking-tight">Sign in</h2>
      <p class="mt-1 muted">Welcome back. Use your account or a demo role below.</p>

      <form class="mt-8 space-y-4" [formGroup]="form" (ngSubmit)="submit()">
        <div>
          <label class="label" for="email">Email</label>
          <input id="email" type="email" class="input" formControlName="email" autocomplete="email" />
        </div>
        <div>
          <label class="label" for="password">Password</label>
          <input id="password" type="password" class="input" formControlName="password" autocomplete="current-password" />
        </div>
        @if (error()) {
          <p class="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700" role="alert">{{ error() }}</p>
        }
        <button type="submit" class="btn-primary w-full" [disabled]="busy()">
          @if (busy()) {
            <lucide-icon [img]="icons.LoaderCircle" class="size-4 animate-spin" />
          }
          Sign in
        </button>
      </form>

      <div class="mt-8">
        <p class="mb-3 text-xs font-medium tracking-wide text-slate-500 uppercase">Try a demo account</p>
        <div class="grid grid-cols-2 gap-2">
          @for (demo of demos; track demo.email) {
            <button
              type="button"
              class="rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-left shadow-sm hover:border-brand-500 hover:bg-brand-50 disabled:opacity-50"
              [disabled]="busy()"
              (click)="useDemo(demo.email)"
            >
              <span class="block text-sm font-medium">{{ demo.role }}</span>
              <span class="block text-xs text-slate-500">{{ demo.hint }}</span>
            </button>
          }
        </div>
      </div>

      <p class="mt-8 text-center text-sm text-slate-600">
        New here? <a routerLink="/register" class="font-medium text-brand-700 hover:underline">Create an account</a>
      </p>
    </app-auth-layout>
  `,
})
export class LoginPage {
  /** Where to go after signing in (set by the auth guard). */
  readonly returnUrl = input<string>();

  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  protected readonly form = inject(FormBuilder).nonNullable.group({
    email: ['', [Validators.required, Validators.email]],
    password: ['', Validators.required],
  });
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly demos = DEMO_ACCOUNTS;
  protected readonly icons = { LoaderCircle };

  protected useDemo(email: string) {
    this.form.setValue({ email, password: DEMO_PASSWORD });
    this.submit();
  }

  protected submit() {
    if (this.form.invalid) {
      this.error.set('Enter your email and password.');
      return;
    }
    this.busy.set(true);
    this.error.set('');
    const { email, password } = this.form.getRawValue();
    this.auth.login(email, password).subscribe({
      next: () => void this.router.navigateByUrl(this.safeReturnUrl()),
      error: (e: unknown) => {
        this.error.set(errorMessage(e, 'Could not sign in. Is the API running?'));
        this.busy.set(false);
      },
    });
  }

  /** Only same-app paths, so a crafted link cannot bounce the user to another site. */
  private safeReturnUrl() {
    const url = this.returnUrl();
    return url && url.startsWith('/') && !url.startsWith('//') ? url : '/dashboard';
  }
}
