import { Component, computed, DestroyRef, effect, inject, signal, untracked } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { ChevronLeft, ChevronRight, LucideAngularModule, Search, TicketPlus } from 'lucide-angular';
import { catchError, debounceTime, of, Subject, switchMap } from 'rxjs';
import { ApiService, errorMessage } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { CATEGORY_LABEL, PRIORITY_LABEL, timeAgo } from '../../core/format';
import { CATEGORIES, PRIORITIES, type Assignee, type Page, type Ticket, type TicketQuery, type TicketStatus } from '../../core/models';
import { RealtimeService } from '../../core/realtime.service';
import { ToastService } from '../../core/toast.service';
import { Avatar, PriorityLabel, SlaBadge, StatusBadge } from '../../shared/badges';

const OPEN = 'new,pending_approval,approved,in_progress,on_hold';
const TABS: Array<{ label: string; status: string }> = [
  { label: 'All', status: '' },
  { label: 'Open', status: OPEN },
  { label: 'Pending approval', status: 'pending_approval' },
  { label: 'In progress', status: 'in_progress' },
  { label: 'On hold', status: 'on_hold' },
  { label: 'Resolved', status: 'resolved' },
  { label: 'Closed', status: 'closed,rejected' },
];
const SORTS = [
  { value: 'newest', label: 'Newest' },
  { value: 'updated', label: 'Recently updated' },
  { value: 'priority', label: 'Priority' },
  { value: 'sla', label: 'SLA due soonest' },
  { value: 'oldest', label: 'Oldest' },
];
const PAGE_SIZE = 20;

/**
 * The ticket list. Every filter lives in the URL, so a filtered view can be
 * bookmarked or shared and the back button works, and the dashboard tiles can
 * link straight to "unassigned" or "overdue".
 */
@Component({
  selector: 'app-ticket-list-page',
  imports: [FormsModule, RouterLink, LucideAngularModule, StatusBadge, PriorityLabel, SlaBadge, Avatar],
  template: `
    <div class="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 class="text-2xl font-semibold tracking-tight">{{ auth.isStaff() ? 'Tickets' : 'My tickets' }}</h1>
        <p class="mt-1 muted">{{ page()?.total ?? 0 }} {{ (page()?.total ?? 0) === 1 ? 'ticket' : 'tickets' }} match these filters</p>
      </div>
      <a routerLink="/tickets/new" class="btn-primary"><lucide-icon [img]="icons.TicketPlus" class="size-4" /> New ticket</a>
    </div>

    <div class="card">
      <div class="flex gap-1 overflow-x-auto overflow-y-hidden border-b border-slate-200 px-3" role="tablist" aria-label="Status">
        @for (tab of tabs; track tab.label) {
          <button
            type="button"
            role="tab"
            class="-mb-px border-b-2 px-3 py-3 text-sm font-medium whitespace-nowrap"
            [class]="statusParam() === tab.status ? 'border-brand-600 text-brand-700' : 'border-transparent text-slate-500 hover:text-slate-800'"
            [attr.aria-selected]="statusParam() === tab.status"
            (click)="set({ status: tab.status || null })"
          >
            {{ tab.label }}
          </button>
        }
      </div>

      <div class="flex flex-wrap items-center gap-2 border-b border-slate-100 p-3">
        <div class="relative min-w-48 flex-1">
          <span class="pointer-events-none absolute inset-y-0 left-3 flex items-center text-slate-400"><lucide-icon [img]="icons.Search" class="size-4" /></span>
          <input type="search" class="input pl-9" placeholder="Search title and description" [ngModel]="query().q ?? ''" (ngModelChange)="search$.next($event)" aria-label="Search" />
        </div>
        <select class="input w-auto" [ngModel]="param('priority')" (ngModelChange)="set({ priority: $event || null })" aria-label="Priority">
          <option value="">Any priority</option>
          @for (p of priorities; track p) {
            <option [value]="p">{{ priorityLabels[p] }}</option>
          }
        </select>
        <select class="input w-auto" [ngModel]="param('category')" (ngModelChange)="set({ category: $event || null })" aria-label="Category">
          <option value="">Any category</option>
          @for (c of categories; track c) {
            <option [value]="c">{{ categoryLabels[c] }}</option>
          }
        </select>
        @if (auth.isStaff()) {
          <select class="input w-auto" [ngModel]="param('assignee')" (ngModelChange)="set({ assignee: $event || null })" aria-label="Assignee">
            <option value="">Anyone</option>
            <option value="me">Assigned to me</option>
            <option value="unassigned">Unassigned</option>
            @for (a of assignees(); track a.id) {
              <option [value]="a.id">{{ a.name }}</option>
            }
          </select>
        }
        <label class="inline-flex items-center gap-2 rounded-lg px-2 text-sm text-slate-600">
          <input type="checkbox" class="size-4 rounded border-slate-300 text-brand-600" [ngModel]="query().breached === true" (ngModelChange)="set({ breached: $event ? 'true' : null })" />
          Overdue only
        </label>
        <select class="input ml-auto w-auto" [ngModel]="query().sort" (ngModelChange)="set({ sort: $event === 'newest' ? null : $event })" aria-label="Sort">
          @for (s of sorts; track s.value) {
            <option [value]="s.value">{{ s.label }}</option>
          }
        </select>
      </div>

      <div class="overflow-x-auto transition-opacity" [class.opacity-60]="loading()">
        <table class="w-full min-w-[56rem]">
          <thead class="bg-slate-50">
            <tr>
              <th class="table-head">Ticket</th>
              <th class="table-head">Status</th>
              <th class="table-head">Priority</th>
              <th class="table-head">Category</th>
              <th class="table-head">Assignee</th>
              <th class="table-head">SLA</th>
              <th class="table-head text-right">Created</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-slate-100">
            @for (t of page()?.items ?? []; track t.id) {
              <tr class="cursor-pointer transition-colors hover:bg-slate-50" [class.bg-amber-50]="flashed().has(t.id)" (click)="open(t)">
                <!-- w-full + max-w-0: this column takes the leftover width and truncates long titles. -->
                <td class="table-cell w-full max-w-0">
                  <a [routerLink]="['/tickets', t.id]" [title]="t.title" class="block truncate font-medium text-slate-900 hover:text-brand-700" (click)="$event.stopPropagation()">
                    <span class="mr-1.5 font-mono text-xs text-slate-400">{{ t.code }}</span>{{ t.title }}
                  </a>
                  <span class="text-xs text-slate-500">{{ t.requesterName }}</span>
                </td>
                <td class="table-cell"><app-status-badge [status]="t.status" /></td>
                <td class="table-cell"><app-priority [priority]="t.priority" /></td>
                <td class="table-cell whitespace-nowrap text-slate-600">{{ categoryLabels[t.category] }}</td>
                <td class="table-cell">
                  @if (t.assigneeName) {
                    <span class="flex items-center gap-2 whitespace-nowrap text-slate-700"><app-avatar [name]="t.assigneeName" size="sm" />{{ t.assigneeName }}</span>
                  } @else {
                    <span class="text-slate-400">Unassigned</span>
                  }
                </td>
                <td class="table-cell"><app-sla [ticket]="t" /></td>
                <td class="table-cell text-right whitespace-nowrap text-slate-500" [title]="t.createdAt">{{ ago(t.createdAt) }}</td>
              </tr>
            } @empty {
              <tr>
                <td colspan="7" class="px-4 py-16 text-center text-sm text-slate-500">
                  @if (loading()) {
                    Loading tickets…
                  } @else {
                    No tickets match these filters.
                  }
                </td>
              </tr>
            }
          </tbody>
        </table>
      </div>

      @if (page(); as p) {
        @if (p.total > p.pageSize) {
          <div class="flex items-center justify-between border-t border-slate-100 px-4 py-3 text-sm text-slate-600">
            <span>{{ (p.page - 1) * p.pageSize + 1 }}–{{ min(p.page * p.pageSize, p.total) }} of {{ p.total }}</span>
            <div class="flex gap-2">
              <button type="button" class="btn-secondary btn-sm" [disabled]="p.page <= 1" (click)="set({ page: p.page - 1 > 1 ? '' + (p.page - 1) : null }, false)">
                <lucide-icon [img]="icons.ChevronLeft" class="size-4" /> Previous
              </button>
              <button type="button" class="btn-secondary btn-sm" [disabled]="p.page * p.pageSize >= p.total" (click)="set({ page: '' + (p.page + 1) }, false)">
                Next <lucide-icon [img]="icons.ChevronRight" class="size-4" />
              </button>
            </div>
          </div>
        }
      }
    </div>
  `,
})
export class TicketListPage {
  protected readonly auth = inject(AuthService);
  private readonly api = inject(ApiService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly toast = inject(ToastService);

  protected readonly tabs = TABS;
  protected readonly sorts = SORTS;
  protected readonly priorities = PRIORITIES;
  protected readonly categories = CATEGORIES;
  protected readonly priorityLabels = PRIORITY_LABEL;
  protected readonly categoryLabels = CATEGORY_LABEL;
  protected readonly icons = { ChevronLeft, ChevronRight, Search, TicketPlus };
  protected readonly min = Math.min;
  protected readonly ago = (iso: string) => timeAgo(iso);

  protected readonly page = signal<Page<Ticket> | null>(null);
  protected readonly loading = signal(true);
  protected readonly assignees = signal<Assignee[]>([]);
  /** Rows that just changed live, highlighted for a moment. */
  protected readonly flashed = signal(new Set<string>());
  protected readonly search$ = new Subject<string>();
  private readonly load$ = new Subject<TicketQuery>();

  private readonly params = toSignal(this.route.queryParamMap, { requireSync: true });
  protected readonly statusParam = computed(() => this.params().get('status') ?? '');
  protected readonly query = computed<TicketQuery>(() => {
    const p = this.params();
    const list = <T extends string>(key: string) => (p.get(key) ? (p.get(key)!.split(',') as T[]) : undefined);
    return {
      status: list<TicketStatus>('status'),
      priority: list('priority'),
      category: list('category'),
      assignee: p.get('assignee') ?? undefined,
      breached: p.get('breached') === 'true' ? true : undefined,
      q: p.get('q') ?? undefined,
      sort: (p.get('sort') as TicketQuery['sort']) ?? 'newest',
      page: Number(p.get('page') ?? 1) || 1,
      pageSize: PAGE_SIZE,
    };
  });

  constructor() {
    effect(() => {
      const query = this.query();
      untracked(() => this.load(query));
    });
    if (this.auth.isStaff()) this.api.assignees().subscribe((a) => this.assignees.set(a));

    const destroyRef = inject(DestroyRef);
    this.search$.pipe(debounceTime(300), takeUntilDestroyed(destroyRef)).subscribe((q) => this.set({ q: q.trim() || null }));
    inject(RealtimeService)
      .ticketChanges.pipe(takeUntilDestroyed(destroyRef))
      .subscribe((change) => this.flash(change.id));
    inject(RealtimeService)
      .ticketChanges.pipe(debounceTime(700), takeUntilDestroyed(destroyRef))
      .subscribe(() => this.load(this.query()));
    // switchMap drops a slower, older response so it can never overwrite a newer filter's results.
    this.load$
      .pipe(
        switchMap((query) => this.api.tickets(query).pipe(catchError((e: unknown) => (this.toast.error('Could not load tickets', errorMessage(e)), of(null))))),
        takeUntilDestroyed(destroyRef),
      )
      .subscribe((page) => {
        if (page) this.page.set(page);
        this.loading.set(false);
      });
  }

  protected param(key: string) {
    return this.params().get(key) ?? '';
  }

  /** Updates filters in the URL. Changing a filter goes back to page 1. */
  protected set(changes: Record<string, string | null>, resetPage = true) {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: resetPage ? { ...changes, page: null } : changes,
      queryParamsHandling: 'merge',
    });
  }

  protected open(ticket: Ticket) {
    void this.router.navigate(['/tickets', ticket.id]);
  }

  private load(query: TicketQuery) {
    this.loading.set(true);
    this.load$.next(query);
  }

  private flash(id: string) {
    this.flashed.update((ids) => new Set(ids).add(id));
    setTimeout(() => {
      this.flashed.update((ids) => {
        const next = new Set(ids);
        next.delete(id);
        return next;
      });
    }, 2500);
  }
}
