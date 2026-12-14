import { Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { Clock, Gauge, Hourglass, Inbox, LucideAngularModule, ShieldCheck, Sparkles, TriangleAlert } from 'lucide-angular';
import { debounceTime, forkJoin } from 'rxjs';
import { ApiService, errorMessage } from '../../core/api.service';
import { CATEGORY_LABEL } from '../../core/format';
import type { AgentRow, Breakdown, Summary, Ticket, VolumePoint } from '../../core/models';
import { RealtimeService } from '../../core/realtime.service';
import { ToastService } from '../../core/toast.service';
import { Avatar } from '../../shared/badges';
import { CategoryBars } from '../../shared/category-bars';
import { StatTile } from '../../shared/stat-tile';
import { TicketRows } from '../../shared/ticket-rows';
import { VolumeChart } from '../../shared/volume-chart';

@Component({
  selector: 'app-manager-dashboard',
  imports: [RouterLink, LucideAngularModule, StatTile, VolumeChart, CategoryBars, TicketRows, Avatar],
  template: `
    <!-- One filter row scopes every number and chart below it. -->
    <div class="mb-4 flex flex-wrap items-center justify-between gap-3">
      <div class="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 shadow-sm" role="group" aria-label="Period">
        @for (d of periods; track d) {
          <button
            type="button"
            class="rounded-md px-3 py-1.5 text-sm font-medium"
            [class]="days() === d ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'"
            [attr.aria-pressed]="days() === d"
            (click)="setDays(d)"
          >
            {{ d }} days
          </button>
        }
      </div>
      <p class="text-xs text-slate-500">Updates live as tickets change</p>
    </div>

    <div class="grid gap-4 transition-opacity sm:grid-cols-2 xl:grid-cols-4" [class.opacity-60]="loading()">
      <app-stat-tile label="Open tickets" [value]="summary()?.openTickets ?? null" [icon]="icons.Inbox" [hint]="summary() ? summary()!.unassigned + ' unassigned' : ''" link="/tickets" [query]="{ assignee: 'unassigned', status: 'new,approved' }" />
      <app-stat-tile label="Awaiting approval" [value]="summary()?.pendingApproval ?? null" [icon]="icons.ShieldCheck" chip="bg-amber-50 text-amber-700" hint="Review requests" link="/tickets" [query]="{ status: 'pending_approval' }" />
      <app-stat-tile label="Open past SLA" [value]="summary()?.breachedOpen ?? null" [icon]="icons.TriangleAlert" chip="bg-rose-50 text-rose-700" hint="See overdue tickets" link="/tickets" [query]="{ breached: 'true' }" />
      <app-stat-tile label="SLA met" [value]="pct(summary()?.slaMetPct)" [icon]="icons.Gauge" chip="bg-emerald-50 text-emerald-700" [hint]="summary() ? 'Of ' + summary()!.resolvedInPeriod + ' resolved in ' + days() + ' days' : ''" />
      <app-stat-tile label="Avg. resolution" [value]="hours(summary()?.avgResolutionHours)" [icon]="icons.Hourglass" hint="From raised to resolved" />
      <app-stat-tile label="Avg. first response" [value]="minutes(summary()?.avgFirstResponseMinutes)" [icon]="icons.Clock" hint="Until a person replies" />
      <app-stat-tile label="Created" [value]="summary()?.createdInPeriod ?? null" [icon]="icons.Inbox" [hint]="'In the last ' + days() + ' days'" />
      <app-stat-tile label="Triaged by AI" [value]="pct(summary()?.aiTriagedPct)" [icon]="icons.Sparkles" chip="bg-violet-50 text-violet-700" hint="Category and priority set by Claude" />
    </div>

    <div class="mt-4 grid gap-4 lg:grid-cols-3" [class.opacity-60]="loading()">
      <section class="card p-5 lg:col-span-2">
        <h2 class="card-title mb-3">Tickets created vs resolved</h2>
        <app-volume-chart [points]="volume()" />
      </section>
      <section class="card p-5">
        <h2 class="card-title mb-4">By category</h2>
        <app-category-bars [items]="breakdown()?.byCategory ?? []" [labels]="categoryLabels" />
      </section>
    </div>

    <div class="mt-4 grid gap-4 lg:grid-cols-2">
      <section class="card overflow-hidden">
        <div class="flex items-center justify-between px-5 pt-5 pb-3">
          <h2 class="card-title">Waiting for your approval</h2>
          <a routerLink="/tickets" [queryParams]="{ status: 'pending_approval' }" class="text-xs font-medium text-brand-700 hover:underline">View all</a>
        </div>
        <app-ticket-rows [tickets]="approvals()" actionLabel="Approve" empty="No requests waiting. Nice." (act)="approve($event)" />
      </section>
      <section class="card overflow-hidden">
        <div class="px-5 pt-5 pb-3"><h2 class="card-title">Agent performance</h2></div>
        <div class="overflow-x-auto">
          <table class="w-full">
            <thead class="border-y border-slate-100 bg-slate-50">
              <tr>
                <th class="table-head">Agent</th>
                <th class="table-head text-right">Open</th>
                <th class="table-head text-right">Resolved</th>
                <th class="table-head text-right">Avg. hours</th>
                <th class="table-head text-right">SLA met</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-100">
              @for (a of agents(); track a.agentId) {
                <tr>
                  <td class="table-cell"><span class="flex items-center gap-2"><app-avatar [name]="a.agent" size="sm" />{{ a.agent }}</span></td>
                  <td class="table-cell num text-right">{{ a.openTickets }}</td>
                  <td class="table-cell num text-right">{{ a.resolvedTickets }}</td>
                  <td class="table-cell num text-right">{{ a.avgResolutionHours ?? '—' }}</td>
                  <td class="table-cell num text-right">{{ pct(a.slaMetPct) }}</td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      </section>
    </div>
  `,
})
export class ManagerDashboard {
  private readonly api = inject(ApiService);
  private readonly toast = inject(ToastService);

  protected readonly periods = [7, 30, 90];
  protected readonly days = signal(30);
  protected readonly loading = signal(true);
  protected readonly summary = signal<Summary | null>(null);
  protected readonly volume = signal<VolumePoint[]>([]);
  protected readonly breakdown = signal<Breakdown | null>(null);
  protected readonly agents = signal<AgentRow[]>([]);
  protected readonly approvals = signal<Ticket[] | null>(null);
  protected readonly categoryLabels = CATEGORY_LABEL;
  protected readonly icons = { Clock, Gauge, Hourglass, Inbox, ShieldCheck, Sparkles, TriangleAlert };

  constructor() {
    this.load();
    // Hold the current numbers on screen (dimmed) while fresh ones load: no skeleton flash.
    inject(RealtimeService)
      .ticketChanges.pipe(debounceTime(800), takeUntilDestroyed(inject(DestroyRef)))
      .subscribe(() => this.load());
  }

  protected setDays(days: number) {
    this.days.set(days);
    this.load();
  }

  protected approve(ticket: Ticket) {
    this.api.transition(ticket.id, 'approve').subscribe({
      next: () => {
        this.toast.success(`${ticket.code} approved`);
        this.load();
      },
      error: (e: unknown) => this.toast.error('Could not approve', errorMessage(e)),
    });
  }

  protected pct = (v: number | null | undefined) => (v === null || v === undefined ? '—' : `${v}%`);
  protected hours = (v: number | null | undefined) => (v === null || v === undefined ? '—' : `${v} h`);
  protected minutes = (v: number | null | undefined) => {
    if (v === null || v === undefined) return '—';
    return v < 90 ? `${v} min` : `${(v / 60).toFixed(1)} h`;
  };

  private load() {
    this.loading.set(true);
    const days = this.days();
    forkJoin({
      summary: this.api.summary(days),
      volume: this.api.volume(days),
      breakdown: this.api.breakdown(days),
      agents: this.api.agents(),
      approvals: this.api.tickets({ status: ['pending_approval'], sort: 'oldest', pageSize: 5 }),
    }).subscribe({
      next: (r) => {
        this.summary.set(r.summary);
        this.volume.set(r.volume);
        this.breakdown.set(r.breakdown);
        this.agents.set(r.agents);
        this.approvals.set(r.approvals.items);
        this.loading.set(false);
      },
      error: (e: unknown) => {
        this.loading.set(false);
        this.toast.error('Could not load the dashboard', errorMessage(e));
      },
    });
  }
}
