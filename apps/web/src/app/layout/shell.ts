import { Component, computed, DestroyRef, effect, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet, type IsActiveMatchOptions } from '@angular/router';
import {
  BookOpen,
  LayoutDashboard,
  LogOut,
  LucideAngularModule,
  Menu,
  Search,
  ShieldCheck,
  Sparkles,
  Ticket,
  TicketPlus,
  Users,
  X,
} from 'lucide-angular';
import { debounceTime, filter } from 'rxjs';
import { ApiService } from '../core/api.service';
import { AuthService } from '../core/auth.service';
import { ROLE_LABEL } from '../core/format';
import type { Assignee, Role } from '../core/models';
import { RealtimeService } from '../core/realtime.service';
import { Avatar } from '../shared/badges';
import { NotificationBell } from './notification-bell';

interface NavItem {
  label: string;
  link: string;
  icon: typeof Ticket;
  roles: Role[];
  query?: Record<string, string>;
  badge?: () => number;
  exact?: boolean;
}

@Component({
  selector: 'app-shell',
  imports: [RouterOutlet, RouterLink, RouterLinkActive, FormsModule, LucideAngularModule, Avatar, NotificationBell],
  template: `
    <div class="flex min-h-screen">
      <!-- Sidebar -->
      @if (menuOpen()) {
        <div class="fixed inset-0 z-30 bg-slate-900/40 lg:hidden" (click)="menuOpen.set(false)" aria-hidden="true"></div>
      }
      <aside
        class="fixed inset-y-0 left-0 z-40 flex w-64 flex-col bg-slate-900 text-slate-300 transition-transform lg:translate-x-0"
        [class.-translate-x-full]="!menuOpen()"
      >
        <div class="flex h-16 items-center gap-2.5 px-5">
          <img src="favicon.svg" alt="" class="size-8" />
          <span class="text-lg font-semibold tracking-tight text-white">FlowDesk</span>
          <button type="button" class="ml-auto rounded p-1 hover:bg-slate-800 lg:hidden" (click)="menuOpen.set(false)" aria-label="Close menu">
            <lucide-icon [img]="icons.X" class="size-5" />
          </button>
        </div>

        <nav class="flex-1 space-y-1 px-3 py-4" aria-label="Main">
          @for (item of nav(); track item.label) {
            <a
              [routerLink]="item.link"
              [queryParams]="item.query"
              routerLinkActive="bg-slate-800 text-white"
              [routerLinkActiveOptions]="item.exact ? pathOnly : { exact: false }"
              class="flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium hover:bg-slate-800 hover:text-white"
            >
              <lucide-icon [img]="item.icon" class="size-4.5" />
              {{ item.label }}
              @if (item.badge && item.badge()) {
                <span class="ml-auto rounded-full bg-amber-400 px-2 py-0.5 text-xs font-semibold text-slate-900">{{ item.badge() }}</span>
              }
            </a>
          }
          @if (auth.isStaff()) {
            <a href="/api/docs" target="_blank" rel="noopener" class="flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium hover:bg-slate-800 hover:text-white">
              <lucide-icon [img]="icons.BookOpen" class="size-4.5" /> API docs
            </a>
          }
        </nav>

        @if (auth.isStaff()) {
          <div class="border-t border-slate-800 px-5 py-4">
            <p class="mb-2 text-xs font-medium tracking-wide text-slate-500 uppercase">Team online · {{ realtime.onlineStaff().length }}</p>
            <div class="flex flex-wrap gap-1.5">
              @for (member of team(); track member.id) {
                <span [class.opacity-40]="!isOnline(member.id)"><app-avatar [name]="member.name" size="sm" [online]="isOnline(member.id)" /></span>
              }
            </div>
          </div>
        }

        <div class="flex items-center gap-3 border-t border-slate-800 px-5 py-4">
          <app-avatar [name]="user().name" />
          <div class="min-w-0 flex-1">
            <p class="truncate text-sm font-medium text-white">{{ user().name }}</p>
            <p class="truncate text-xs text-slate-400">{{ roleLabel() }}</p>
          </div>
          <button type="button" class="rounded-lg p-2 hover:bg-slate-800 hover:text-white" (click)="auth.logout()" aria-label="Sign out" title="Sign out">
            <lucide-icon [img]="icons.LogOut" class="size-4.5" />
          </button>
        </div>
      </aside>

      <!-- Main -->
      <div class="flex min-w-0 flex-1 flex-col lg:pl-64">
        <header class="sticky top-0 z-20 flex h-16 items-center gap-3 border-b border-slate-200 bg-white/90 px-4 backdrop-blur sm:px-6">
          <button type="button" class="rounded-lg p-2 text-slate-500 hover:bg-slate-100 lg:hidden" (click)="menuOpen.set(true)" aria-label="Open menu">
            <lucide-icon [img]="icons.Menu" class="size-5" />
          </button>
          <form class="relative max-w-md flex-1" (ngSubmit)="search()" role="search">
            <span class="pointer-events-none absolute inset-y-0 left-3 flex items-center text-slate-400"><lucide-icon [img]="icons.Search" class="size-4" /></span>
            <input
              name="q"
              [(ngModel)]="query"
              type="search"
              placeholder="Search tickets or jump to FD-1042"
              class="input pl-9"
              aria-label="Search tickets"
            />
          </form>
          <div class="ml-auto flex items-center gap-2">
            <span
              class="hidden items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium sm:inline-flex"
              [class]="realtime.connected() ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'"
              [title]="realtime.connected() ? 'Receiving live updates' : 'Reconnecting…'"
            >
              <span class="size-1.5 rounded-full" [class]="realtime.connected() ? 'bg-emerald-500 animate-pulse' : 'bg-slate-400'"></span>
              {{ realtime.connected() ? 'Live' : 'Offline' }}
            </span>
            <app-notification-bell />
          </div>
        </header>
        <main class="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 lg:px-8">
          <router-outlet />
        </main>
      </div>
    </div>
  `,
})
export class Shell {
  protected readonly auth = inject(AuthService);
  protected readonly realtime = inject(RealtimeService);
  private readonly api = inject(ApiService);
  private readonly router = inject(Router);

  protected readonly icons = { BookOpen, LogOut, Menu, Search, X };
  /** "Tickets" stays highlighted while filters change the query string. */
  protected readonly pathOnly: IsActiveMatchOptions = { paths: 'exact', queryParams: 'ignored', matrixParams: 'ignored', fragment: 'ignored' };
  protected readonly menuOpen = signal(false);
  protected query = '';
  protected readonly pendingApprovals = signal(0);
  protected readonly team = signal<Assignee[]>([]);

  protected readonly user = computed(() => this.auth.user()!);
  protected readonly roleLabel = computed(() => ROLE_LABEL[this.user().role]);

  private readonly items: NavItem[] = [
    { label: 'Dashboard', link: '/dashboard', icon: LayoutDashboard, roles: ['admin', 'manager', 'agent', 'customer'] },
    { label: 'Tickets', link: '/tickets', icon: Ticket, roles: ['admin', 'manager', 'agent'], exact: true },
    { label: 'My tickets', link: '/tickets', icon: Ticket, roles: ['customer'], exact: true },
    { label: 'New ticket', link: '/tickets/new', icon: TicketPlus, roles: ['admin', 'manager', 'agent', 'customer'] },
    {
      label: 'Approvals',
      link: '/tickets',
      query: { status: 'pending_approval' },
      icon: ShieldCheck,
      roles: ['admin', 'manager'],
      badge: () => this.pendingApprovals(),
    },
    { label: 'Insights', link: '/insights', icon: Sparkles, roles: ['admin', 'manager'] },
    { label: 'Users', link: '/admin/users', icon: Users, roles: ['admin'] },
  ];
  protected readonly nav = computed(() => this.items.filter((i) => i.roles.includes(this.user().role)));

  constructor() {
    const destroyRef = inject(DestroyRef);
    this.router.events
      .pipe(
        filter((e) => e instanceof NavigationEnd),
        takeUntilDestroyed(destroyRef),
      )
      .subscribe(() => this.menuOpen.set(false));

    effect(() => {
      if (this.auth.isManager()) this.loadApprovals();
      if (this.auth.isStaff()) this.api.assignees().subscribe((team) => this.team.set(team));
    });
    this.realtime.ticketChanges.pipe(debounceTime(500), takeUntilDestroyed(destroyRef)).subscribe(() => {
      if (this.auth.isManager()) this.loadApprovals();
    });
  }

  protected isOnline(id: string) {
    return this.realtime.onlineStaff().includes(id);
  }

  protected search() {
    const q = this.query.trim();
    void this.router.navigate(['/tickets'], { queryParams: q ? { q } : {} });
  }

  private loadApprovals() {
    this.api.ticketStats().subscribe((s) => this.pendingApprovals.set(s.byStatus.pending_approval ?? 0));
  }
}
