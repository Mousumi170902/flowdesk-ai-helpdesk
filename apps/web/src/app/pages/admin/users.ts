import { Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormBuilder, FormsModule, ReactiveFormsModule, Validators } from '@angular/forms';
import { LucideAngularModule, UserPlus } from 'lucide-angular';
import { debounceTime, Subject } from 'rxjs';
import { ApiService, errorMessage } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { ROLE_LABEL, timeAgo } from '../../core/format';
import type { Page, Role, User } from '../../core/models';
import { ToastService } from '../../core/toast.service';
import { Avatar } from '../../shared/badges';

const ROLES: Role[] = ['admin', 'manager', 'agent', 'customer'];

@Component({
  selector: 'app-users-page',
  imports: [FormsModule, ReactiveFormsModule, LucideAngularModule, Avatar],
  template: `
    <div class="mb-6 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 class="text-2xl font-semibold tracking-tight">Users</h1>
        <p class="mt-1 muted">Manage roles and access. Role changes and deactivation sign the user out everywhere.</p>
      </div>
      <button type="button" class="btn-primary" (click)="showCreate.set(!showCreate())"><lucide-icon [img]="icons.UserPlus" class="size-4" /> Add user</button>
    </div>

    @if (showCreate()) {
      <form class="card mb-6 grid gap-4 p-6 sm:grid-cols-2 lg:grid-cols-5" [formGroup]="form" (ngSubmit)="create()">
        <div><label class="label" for="name">Name</label><input id="name" class="input" formControlName="name" /></div>
        <div class="lg:col-span-2"><label class="label" for="email">Email</label><input id="email" type="email" class="input" formControlName="email" /></div>
        <div><label class="label" for="password">Temporary password</label><input id="password" type="text" class="input" formControlName="password" autocomplete="off" /></div>
        <div>
          <label class="label" for="role">Role</label>
          <select id="role" class="input" formControlName="role">
            @for (r of roles; track r) {
              <option [value]="r">{{ roleLabels[r] }}</option>
            }
          </select>
        </div>
        <div class="flex items-center justify-end gap-2 sm:col-span-2 lg:col-span-5">
          <button type="button" class="btn-secondary" (click)="showCreate.set(false)">Cancel</button>
          <button type="submit" class="btn-primary" [disabled]="busy()">Create user</button>
        </div>
      </form>
    }

    <div class="card overflow-hidden">
      <div class="flex flex-wrap gap-2 border-b border-slate-100 p-3">
        <input type="search" class="input max-w-xs" placeholder="Search name or email" (input)="search$.next($any($event.target).value)" aria-label="Search users" />
        <select class="input w-auto" [ngModel]="role()" (ngModelChange)="role.set($event); load()" aria-label="Role filter">
          <option value="">All roles</option>
          @for (r of roles; track r) {
            <option [value]="r">{{ roleLabels[r] }}</option>
          }
        </select>
      </div>
      <div class="overflow-x-auto">
        <table class="w-full min-w-[40rem]">
          <thead class="bg-slate-50">
            <tr>
              <th class="table-head">User</th>
              <th class="table-head">Role</th>
              <th class="table-head">Status</th>
              <th class="table-head text-right">Joined</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-slate-100">
            @for (u of page()?.items ?? []; track u.id) {
              <tr>
                <td class="table-cell">
                  <span class="flex items-center gap-3">
                    <app-avatar [name]="u.name" />
                    <span><span class="block font-medium">{{ u.name }}</span><span class="block text-xs text-slate-500">{{ u.email }}</span></span>
                  </span>
                </td>
                <td class="table-cell">
                  <select class="input w-auto py-1" [ngModel]="u.role" (ngModelChange)="update(u, { role: $event })" [disabled]="u.id === me()" [attr.aria-label]="'Role of ' + u.name">
                    @for (r of roles; track r) {
                      <option [value]="r">{{ roleLabels[r] }}</option>
                    }
                  </select>
                </td>
                <td class="table-cell">
                  <label class="inline-flex items-center gap-2 text-sm">
                    <input type="checkbox" class="size-4 rounded border-slate-300" [checked]="u.isActive" [disabled]="u.id === me()" (change)="update(u, { isActive: !u.isActive })" />
                    <span [class]="u.isActive ? 'text-emerald-700' : 'text-slate-400'">{{ u.isActive ? 'Active' : 'Deactivated' }}</span>
                  </label>
                </td>
                <td class="table-cell text-right text-slate-500">{{ ago(u.createdAt) }}</td>
              </tr>
            }
          </tbody>
        </table>
      </div>
      @if (page(); as p) {
        <div class="flex items-center justify-between border-t border-slate-100 px-4 py-3 text-sm text-slate-600">
          <span>{{ p.total }} users</span>
          <div class="flex gap-2">
            <button type="button" class="btn-secondary btn-sm" [disabled]="p.page <= 1" (click)="go(p.page - 1)">Previous</button>
            <button type="button" class="btn-secondary btn-sm" [disabled]="p.page * p.pageSize >= p.total" (click)="go(p.page + 1)">Next</button>
          </div>
        </div>
      }
    </div>
  `,
})
export class UsersPage {
  private readonly api = inject(ApiService);
  private readonly toast = inject(ToastService);
  protected readonly me = inject(AuthService).userId;

  protected readonly roles = ROLES;
  protected readonly roleLabels = ROLE_LABEL;
  protected readonly icons = { UserPlus };
  protected readonly ago = (iso: string) => timeAgo(iso);

  protected readonly page = signal<Page<User> | null>(null);
  protected readonly role = signal<Role | ''>('');
  protected readonly q = signal('');
  protected readonly showCreate = signal(false);
  protected readonly busy = signal(false);
  protected readonly search$ = new Subject<string>();
  private pageNumber = 1;

  protected readonly form = inject(FormBuilder).nonNullable.group({
    name: ['', [Validators.required, Validators.minLength(2)]],
    email: ['', [Validators.required, Validators.email]],
    password: ['', [Validators.required, Validators.minLength(8)]],
    role: ['agent' as Role],
  });

  constructor() {
    this.load();
    this.search$.pipe(debounceTime(300), takeUntilDestroyed(inject(DestroyRef))).subscribe((q) => {
      this.q.set(q.trim());
      this.go(1);
    });
  }

  protected go(page: number) {
    this.pageNumber = page;
    this.load();
  }

  protected load() {
    this.api.users({ q: this.q() || undefined, role: this.role() || undefined, page: this.pageNumber, pageSize: 20 }).subscribe({
      next: (p) => this.page.set(p),
      error: (e: unknown) => this.toast.error('Could not load users', errorMessage(e)),
    });
  }

  protected update(user: User, patch: { role?: Role; isActive?: boolean }) {
    this.api.updateUser(user.id, patch).subscribe({
      next: (updated) => {
        this.page.update((p) => (p ? { ...p, items: p.items.map((u) => (u.id === updated.id ? updated : u)) } : p));
        this.toast.success(`${updated.name} updated`);
      },
      error: (e: unknown) => {
        this.toast.error('Could not update user', errorMessage(e));
        this.load();
      },
    });
  }

  protected create() {
    if (this.form.invalid) {
      this.toast.error('Check the form', 'Name, a valid email and an 8+ character password are required.');
      return;
    }
    this.busy.set(true);
    this.api.createUser(this.form.getRawValue()).subscribe({
      next: (user) => {
        this.busy.set(false);
        this.showCreate.set(false);
        this.form.reset({ name: '', email: '', password: '', role: 'agent' });
        this.toast.success(`${user.name} added as ${ROLE_LABEL[user.role]}`);
        this.load();
      },
      error: (e: unknown) => {
        this.busy.set(false);
        this.toast.error('Could not create user', errorMessage(e));
      },
    });
  }
}
