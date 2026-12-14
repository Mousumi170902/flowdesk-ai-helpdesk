import { Component, computed, inject, input } from '@angular/core';
import {
  Clock,
  initials,
  PRIORITY_DOT,
  PRIORITY_LABEL,
  PRIORITY_STYLE,
  SLA_STYLE,
  slaState,
  STATUS_LABEL,
  STATUS_STYLE,
} from '../core/format';
import type { Priority, Ticket, TicketStatus } from '../core/models';

@Component({
  selector: 'app-status-badge',
  template: `<span class="inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap ring-1 ring-inset {{ style() }}">{{
    label()
  }}</span>`,
})
export class StatusBadge {
  readonly status = input.required<TicketStatus>();
  protected readonly label = computed(() => STATUS_LABEL[this.status()]);
  protected readonly style = computed(() => STATUS_STYLE[this.status()]);
}

@Component({
  selector: 'app-priority',
  template: `<span class="inline-flex items-center gap-1.5 text-sm {{ style() }}"
    ><span class="size-2 rounded-full {{ dot() }}" aria-hidden="true"></span>{{ label() }}</span
  >`,
})
export class PriorityLabel {
  readonly priority = input.required<Priority>();
  protected readonly label = computed(() => PRIORITY_LABEL[this.priority()]);
  protected readonly style = computed(() => PRIORITY_STYLE[this.priority()]);
  protected readonly dot = computed(() => PRIORITY_DOT[this.priority()]);
}

/** Live SLA countdown ("3h 20m left", "Overdue 2h") driven by the shared clock. */
@Component({
  selector: 'app-sla',
  template: `<span class="text-sm whitespace-nowrap {{ style() }}">{{ state().label }}</span>`,
})
export class SlaBadge {
  readonly ticket = input.required<Pick<Ticket, 'status' | 'slaDueAt' | 'createdAt' | 'resolvedAt' | 'slaBreached'>>();
  private readonly clock = inject(Clock);
  protected readonly state = computed(() => slaState(this.ticket(), this.clock.now()));
  protected readonly style = computed(() => SLA_STYLE[this.state().tone]);
}

const AVATAR_COLORS = ['bg-indigo-100 text-indigo-700', 'bg-teal-100 text-teal-700', 'bg-amber-100 text-amber-800', 'bg-rose-100 text-rose-700', 'bg-sky-100 text-sky-700'];

@Component({
  selector: 'app-avatar',
  host: { class: 'relative inline-flex shrink-0' },
  template: `
    <span [class]="classes()" [attr.title]="name()">{{ letters() }}</span>
    @if (online()) {
      <span class="absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full bg-emerald-500 ring-2 ring-white" title="Online"></span>
    }
  `,
})
export class Avatar {
  readonly name = input.required<string>();
  readonly size = input<'sm' | 'md'>('md');
  readonly online = input(false);
  protected readonly letters = computed(() => initials(this.name()));
  protected readonly classes = computed(() => {
    const hash = [...this.name()].reduce((h, c) => h + c.charCodeAt(0), 0);
    const size = this.size() === 'sm' ? 'size-6 text-[10px]' : 'size-8 text-xs';
    return `inline-flex items-center justify-center rounded-full font-semibold ${size} ${AVATAR_COLORS[hash % AVATAR_COLORS.length]}`;
  });
}
