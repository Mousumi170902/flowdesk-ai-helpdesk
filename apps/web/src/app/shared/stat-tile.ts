import { Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { LucideAngularModule, type LucideIconData } from 'lucide-angular';

/** A KPI tile: label, value, an optional hint and an optional link to the matching ticket list. */
@Component({
  selector: 'app-stat-tile',
  imports: [LucideAngularModule, RouterLink],
  template: `
    <div class="card flex h-full items-start gap-4 p-5">
      <span class="flex size-10 shrink-0 items-center justify-center rounded-lg {{ chip() }}">
        <lucide-icon [img]="icon()" class="size-5" />
      </span>
      <div class="min-w-0">
        <p class="text-sm text-slate-500">{{ label() }}</p>
        <p class="mt-1 text-2xl font-semibold tracking-tight text-slate-900">{{ value() ?? '—' }}</p>
        @if (hint()) {
          @if (link()) {
            <a [routerLink]="link()" [queryParams]="query()" class="mt-1 inline-block text-xs font-medium text-brand-700 hover:underline">{{ hint() }}</a>
          } @else {
            <p class="mt-1 text-xs text-slate-500">{{ hint() }}</p>
          }
        }
      </div>
    </div>
  `,
})
export class StatTile {
  readonly label = input.required<string>();
  readonly value = input.required<string | number | null>();
  readonly icon = input.required<LucideIconData>();
  readonly hint = input<string>();
  readonly link = input<string>();
  readonly query = input<Record<string, string>>();
  /** Background + text classes for the icon chip. */
  readonly chip = input('bg-brand-50 text-brand-700');
}
