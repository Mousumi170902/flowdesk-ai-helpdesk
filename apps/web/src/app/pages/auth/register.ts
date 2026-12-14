import { Component, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { LoaderCircle, LucideAngularModule } from 'lucide-angular';
import { errorMessage } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { AuthLayout } from './auth-layout';

@Component({
  selector: 'app-register-page',
  imports: [ReactiveFormsModule, RouterLink, LucideAngularModule, AuthLayout],
  template: `
    <app-auth-layout>
      <h2 class="text-2xl font-semibold tracking-tight">Create your account</h2>
      <p class="mt-1 muted">Raise requests and follow them live.</p>

      <form class="mt-8 space-y-4" [formGroup]="form" (ngSubmit)="submit()">
        <div>
          <label class="label" for="name">Full name</label>
          <input id="name" class="input" formControlName="name" autocomplete="name" />
        </div>
        <div>
          <label class="label" for="email">Work email</label>
          <input id="email" type="email" class="input" formControlName="email" autocomplete="email" />
        </div>
        <div>
          <label class="label" for="password">Password</label>
          <input id="password" type="password" class="input" formControlName="password" autocomplete="new-password" aria-describedby="password-hint" />
          <p id="password-hint" class="mt-1.5 text-xs text-slate-500">At least 8 characters, with a letter and a number.</p>
        </div>
        @if (error()) {
          <p class="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700" role="alert">{{ error() }}</p>
        }
        <button type="submit" class="btn-primary w-full" [disabled]="busy()">
          @if (busy()) {
            <lucide-icon [img]="icons.LoaderCircle" class="size-4 animate-spin" />
          }
          Create account
        </button>
      </form>
      <p class="mt-8 text-center text-sm text-slate-600">
        Already have an account? <a routerLink="/login" class="font-medium text-brand-700 hover:underline">Sign in</a>
      </p>
    </app-auth-layout>
  `,
})
export class RegisterPage {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  protected readonly form = inject(FormBuilder).nonNullable.group({
    name: ['', [Validators.required, Validators.minLength(2)]],
    email: ['', [Validators.required, Validators.email]],
    password: ['', [Validators.required, Validators.minLength(8), Validators.pattern(/^(?=.*[A-Za-z])(?=.*\d).+$/)]],
  });
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly icons = { LoaderCircle };

  protected submit() {
    if (this.form.invalid) {
      this.error.set('Please fill in every field. The password needs 8+ characters with a letter and a number.');
      return;
    }
    this.busy.set(true);
    this.error.set('');
    const { name, email, password } = this.form.getRawValue();
    this.auth.register(name, email, password).subscribe({
      next: () => void this.router.navigateByUrl('/dashboard'),
      error: (e: unknown) => {
        this.error.set(errorMessage(e));
        this.busy.set(false);
      },
    });
  }
}
