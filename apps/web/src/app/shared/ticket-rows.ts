import { Component, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { CATEGORY_LABEL, timeAgo } from '../core/format';
import type { Ticket } from '../core/models';
import { PriorityLabel, SlaBadge, StatusBadge } from './badges';

/** Compact ticket list for dashboard cards, with an optional quick action per row. */
@Component({
  selector: 'app-ticket-rows',
  imports: [RouterLink, StatusBadge, PriorityLabel, SlaBadge],
  template: `
    <ul class="divide-y divide-slate-100" [attr.aria-busy]="tickets() === null">
      @for (t of tickets() ?? []; track t.id) {
        <li class="flex items-center gap-4 px-5 py-3 hover:bg-slate-50">
          <a [routerLink]="['/tickets', t.id]" class="min-w-0 flex-1">
            <p class="truncate text-sm font-medium text-slate-900">
              <span class="mr-1.5 font-mono text-xs text-slate-400">{{ t.code }}</span>{{ t.title }}
            </p>
            <p class="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
              <app-status-badge [status]="t.status" />
              <app-priority [priority]="t.priority" />
              <span>{{ categories[t.category] }}</span>
              <span>{{ showRequester() ? t.requesterName + ' · ' : '' }}{{ ago(t.updatedAt) }}</span>
            </p>
          </a>
          <app-sla [ticket]="t" class="hidden sm:block" />
          @if (actionLabel()) {
            <button type="button" class="btn-secondary btn-sm" (click)="act.emit(t)">{{ actionLabel() }}</button>
          }
        </li>
      } @empty {
        <li class="px-5 py-10 text-center text-sm text-slate-500">{{ tickets() === null ? 'Loading…' : empty() }}</li>
      }
    </ul>
  `,
})
export class TicketRows {
  /** null while the first load is in flight, so the empty message is not shown too early. */
  readonly tickets = input.required<Ticket[] | null>();
  readonly empty = input('Nothing here.');
  readonly actionLabel = input<string>();
  readonly showRequester = input(true);
  readonly act = output<Ticket>();
  protected readonly categories = CATEGORY_LABEL;
  protected readonly ago = (iso: string) => timeAgo(iso);
}
