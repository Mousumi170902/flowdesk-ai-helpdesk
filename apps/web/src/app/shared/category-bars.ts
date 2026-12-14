import { Component, computed, input } from '@angular/core';

/**
 * Ranked horizontal bars drawn in HTML: one series, so one colour (categorical
 * slot 1) for every bar, the value printed at each bar's tip, and the bar
 * rounded only at its data end.
 */
@Component({
  selector: 'app-category-bars',
  template: `
    <ul class="space-y-3" role="list">
      @for (row of rows(); track row.key) {
        <li class="grid grid-cols-[6rem_1fr] items-center gap-3 text-sm" [attr.aria-label]="row.label + ': ' + row.value">
          <span class="truncate text-slate-600">{{ row.label }}</span>
          <span class="flex items-center gap-2">
            <span class="h-3 rounded-r bg-[#257de0]" [style.width.%]="row.pct" [style.min-width.px]="row.value ? 2 : 0"></span>
            <span class="num text-xs font-medium text-slate-900">{{ row.value }}</span>
          </span>
        </li>
      } @empty {
        <li class="text-sm text-slate-500">No tickets in this period.</li>
      }
    </ul>
  `,
})
export class CategoryBars {
  readonly items = input.required<Array<{ key: string; count: number }>>();
  readonly labels = input.required<Record<string, string>>();

  protected readonly rows = computed(() => {
    const max = Math.max(1, ...this.items().map((i) => i.count));
    // Leave room after the longest bar for its value label.
    return this.items().map((i) => ({ key: i.key, label: this.labels()[i.key] ?? i.key, value: i.count, pct: (i.count / max) * 85 }));
  });
}
