import { Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router, RouterLink } from '@angular/router';
import { Gauge, Inbox, ListChecks, LucideAngularModule, TriangleAlert } from 'lucide-angular';
import { debounceTime, forkJoin } from 'rxjs';
import { ApiService, errorMessage } from '../../core/api.service';
import type { Summary, Ticket, TicketStats, VolumePoint } from '../../core/models';
import { RealtimeService } from '../../core/realtime.service';
import { ToastService } from '../../core/toast.service';
import { StatTile } from '../../shared/stat-tile';
import { TicketRows } from '../../shared/ticket-rows';
import { VolumeChart } from '../../shared/volume-chart';

@Component({
  selector: 'app-agent-dashboard',
  imports: [RouterLink, LucideAngularModule, StatTile, TicketRows, VolumeChart],
  template: `
    <div class="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      <app-stat-tile label="My open tickets" [value]="stats()?.assignedToMeOpen ?? null" [icon]="icons.ListChecks" hint="Open my queue" link="/tickets" [query]="{ assignee: 'me', status: openStatuses }" />
      <app-stat-tile label="Unassigned" [value]="summary()?.unassigned ?? null" [icon]="icons.Inbox" chip="bg-sky-50 text-sky-700" hint="Pick one up" link="/tickets" [query]="{ assignee: 'unassigned', status: 'new,approved' }" />
      <app-stat-tile label="Open past SLA" [value]="summary()?.breachedOpen ?? null" [icon]="icons.TriangleAlert" chip="bg-rose-50 text-rose-700" hint="Across the team" link="/tickets" [query]="{ breached: 'true' }" />
      <app-stat-tile label="Team SLA met" [value]="summary()?.slaMetPct === null || summary() === null ? '—' : summary()!.slaMetPct + '%'" [icon]="icons.Gauge" chip="bg-emerald-50 text-emerald-700" hint="Last 30 days" />
    </div>

    <div class="mt-4 grid gap-4 lg:grid-cols-2">
      <section class="card overflow-hidden">
        <div class="flex items-center justify-between px-5 pt-5 pb-3">
          <h2 class="card-title">My queue · due first</h2>
          <a routerLink="/tickets" [queryParams]="{ assignee: 'me', status: openStatuses, sort: 'sla' }" class="text-xs font-medium text-brand-700 hover:underline">View all</a>
        </div>
        <app-ticket-rows [tickets]="mine()" empty="Your queue is clear." />
      </section>
      <section class="card overflow-hidden">
        <div class="flex items-center justify-between px-5 pt-5 pb-3">
          <h2 class="card-title">Unassigned · highest priority first</h2>
          <a routerLink="/tickets" [queryParams]="{ assignee: 'unassigned', status: 'new,approved', sort: 'priority' }" class="text-xs font-medium text-brand-700 hover:underline">View all</a>
        </div>
        <app-ticket-rows [tickets]="unassigned()" actionLabel="Start" empty="Nothing waiting to be picked up." (act)="start($event)" />
      </section>
    </div>

    <section class="card mt-4 p-5">
      <h2 class="card-title mb-3">Team volume · last 14 days</h2>
      <app-volume-chart [points]="volume()" />
    </section>
  `,
})
export class AgentDashboard {
  private readonly api = inject(ApiService);
  private readonly toast = inject(ToastService);
  private readonly router = inject(Router);

  protected readonly openStatuses = 'new,approved,in_progress,on_hold';
  protected readonly stats = signal<TicketStats | null>(null);
  protected readonly summary = signal<Summary | null>(null);
  protected readonly mine = signal<Ticket[] | null>(null);
  protected readonly unassigned = signal<Ticket[] | null>(null);
  protected readonly volume = signal<VolumePoint[]>([]);
  protected readonly icons = { Gauge, Inbox, ListChecks, TriangleAlert };

  constructor() {
    this.load();
    inject(RealtimeService)
      .ticketChanges.pipe(debounceTime(800), takeUntilDestroyed(inject(DestroyRef)))
      .subscribe(() => this.load());
  }

  /** Picking up a ticket assigns it to me and starts the clock on first response. */
  protected start(ticket: Ticket) {
    this.api.transition(ticket.id, 'start').subscribe({
      next: () => void this.router.navigate(['/tickets', ticket.id]),
      error: (e: unknown) => this.toast.error(`Could not start ${ticket.code}`, errorMessage(e)),
    });
  }

  private load() {
    forkJoin({
      stats: this.api.ticketStats(),
      summary: this.api.summary(30),
      mine: this.api.tickets({ assignee: 'me', status: ['new', 'approved', 'in_progress', 'on_hold'], sort: 'sla', pageSize: 6 }),
      unassigned: this.api.tickets({ assignee: 'unassigned', status: ['new', 'approved'], sort: 'priority', pageSize: 6 }),
      volume: this.api.volume(14),
    }).subscribe({
      next: (r) => {
        this.stats.set(r.stats);
        this.summary.set(r.summary);
        this.mine.set(r.mine.items);
        this.unassigned.set(r.unassigned.items);
        this.volume.set(r.volume);
      },
      error: (e: unknown) => this.toast.error('Could not load the dashboard', errorMessage(e)),
    });
  }
}
