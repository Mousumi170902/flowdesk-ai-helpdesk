import { Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { CircleCheck, Inbox, ListChecks, LucideAngularModule, TicketPlus } from 'lucide-angular';
import { debounceTime, forkJoin } from 'rxjs';
import { ApiService, errorMessage } from '../../core/api.service';
import type { Ticket, TicketStats } from '../../core/models';
import { RealtimeService } from '../../core/realtime.service';
import { ToastService } from '../../core/toast.service';
import { StatTile } from '../../shared/stat-tile';
import { TicketRows } from '../../shared/ticket-rows';

@Component({
  selector: 'app-requester-dashboard',
  imports: [RouterLink, LucideAngularModule, StatTile, TicketRows],
  template: `
    <div class="grid gap-4 sm:grid-cols-3">
      <app-stat-tile label="Open requests" [value]="stats()?.open ?? null" [icon]="icons.Inbox" hint="Being worked on or waiting" link="/tickets" [query]="{ status: 'new,pending_approval,approved,in_progress,on_hold' }" />
      <app-stat-tile label="Needs your confirmation" [value]="toConfirm()" [icon]="icons.ListChecks" chip="bg-amber-50 text-amber-700" hint="Resolved: close or reopen" link="/tickets" [query]="{ status: 'resolved' }" />
      <app-stat-tile label="Closed" [value]="stats() ? (stats()!.byStatus.closed ?? 0) : null" [icon]="icons.CircleCheck" chip="bg-emerald-50 text-emerald-700" [hint]="stats() ? stats()!.total + ' requests in total' : ''" />
    </div>

    @if (resolved()?.length) {
      <section class="card mt-4 overflow-hidden border-amber-200">
        <div class="px-5 pt-5 pb-3">
          <h2 class="card-title">Resolved: did this fix it?</h2>
          <p class="muted mt-0.5">Confirm to close the ticket, or reopen it if the problem is back.</p>
        </div>
        <app-ticket-rows [tickets]="resolved()" [showRequester]="false" />
      </section>
    }

    <section class="card mt-4 overflow-hidden">
      <div class="flex items-center justify-between px-5 pt-5 pb-3">
        <h2 class="card-title">Recent activity on your tickets</h2>
        <a routerLink="/tickets/new" class="btn-primary btn-sm"><lucide-icon [img]="icons.TicketPlus" class="size-4" /> New ticket</a>
      </div>
      <app-ticket-rows [tickets]="recent()" [showRequester]="false" empty="You have not raised any tickets yet." />
    </section>
  `,
})
export class RequesterDashboard {
  private readonly api = inject(ApiService);
  private readonly toast = inject(ToastService);

  protected readonly stats = signal<TicketStats | null>(null);
  protected readonly recent = signal<Ticket[] | null>(null);
  protected readonly resolved = signal<Ticket[] | null>(null);
  protected readonly toConfirm = computed(() => {
    const s = this.stats();
    return s ? (s.byStatus.resolved ?? 0) : null;
  });
  protected readonly icons = { CircleCheck, Inbox, ListChecks, TicketPlus };

  constructor() {
    this.load();
    inject(RealtimeService)
      .ticketChanges.pipe(debounceTime(500), takeUntilDestroyed(inject(DestroyRef)))
      .subscribe(() => this.load());
  }

  private load() {
    forkJoin({
      stats: this.api.ticketStats(),
      recent: this.api.tickets({ sort: 'updated', pageSize: 8 }),
      resolved: this.api.tickets({ status: ['resolved'], sort: 'updated', pageSize: 5 }),
    }).subscribe({
      next: (r) => {
        this.stats.set(r.stats);
        this.recent.set(r.recent.items);
        this.resolved.set(r.resolved.items);
      },
      error: (e: unknown) => this.toast.error('Could not load your tickets', errorMessage(e)),
    });
  }
}
