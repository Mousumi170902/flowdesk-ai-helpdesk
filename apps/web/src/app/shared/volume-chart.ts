import { Component, computed, DestroyRef, effect, ElementRef, inject, input, signal, viewChild } from '@angular/core';
import {
  CategoryScale,
  Chart,
  LinearScale,
  LineController,
  LineElement,
  PointElement,
  Tooltip,
  type ChartConfiguration,
} from 'chart.js';
import type { VolumePoint } from '../core/models';

Chart.register(LineController, LineElement, PointElement, CategoryScale, LinearScale, Tooltip);
Chart.defaults.font.family = `system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif`;

// Categorical slots 1 and 2 of the validated reference palette (light surface).
// Orange sits below 3:1 against white, so the chart ships with a legend and a table view.
const SERIES = [
  { key: 'created' as const, label: 'Created', color: '#257de0' },
  { key: 'resolved' as const, label: 'Resolved', color: '#f47230' },
];
const INK_SECONDARY = '#666666';
const GRID = '#e7e7e7';
const AXIS = '#c2c2c2';

/** Tickets created vs resolved per day: two 2px lines on one axis, with a hover crosshair and a table twin. */
@Component({
  selector: 'app-volume-chart',
  template: `
    <div class="mb-3 flex flex-wrap items-center gap-4 text-xs text-slate-600">
      @for (s of series; track s.key) {
        <span class="inline-flex items-center gap-1.5"
          ><span class="h-0.5 w-4 rounded-full" [style.background]="s.color" aria-hidden="true"></span>{{ s.label }}
          <span class="font-medium text-slate-900">{{ totals()[s.key] }}</span></span
        >
      }
      <button type="button" class="ml-auto text-xs font-medium text-brand-700 hover:underline" (click)="showTable.set(!showTable())">
        {{ showTable() ? 'Show chart' : 'Show table' }}
      </button>
    </div>
    <div class="relative h-64" [class.hidden]="showTable()">
      <canvas #canvas role="img" [attr.aria-label]="ariaLabel()"></canvas>
    </div>
    @if (showTable()) {
      <div class="max-h-64 overflow-auto rounded-lg border border-slate-200">
        <table class="w-full text-sm">
          <thead class="sticky top-0 bg-slate-50">
            <tr><th class="table-head">Day</th><th class="table-head text-right">Created</th><th class="table-head text-right">Resolved</th></tr>
          </thead>
          <tbody class="divide-y divide-slate-100">
            @for (p of points(); track p.day) {
              <tr>
                <td class="px-4 py-1.5 text-slate-600">{{ p.day }}</td>
                <td class="num px-4 py-1.5 text-right">{{ p.created }}</td>
                <td class="num px-4 py-1.5 text-right">{{ p.resolved }}</td>
              </tr>
            }
          </tbody>
        </table>
      </div>
    }
  `,
})
export class VolumeChart {
  readonly points = input.required<VolumePoint[]>();
  protected readonly series = SERIES;
  protected readonly showTable = signal(false);
  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  private chart?: Chart<'line'>;

  protected readonly totals = computed(() => ({
    created: this.points().reduce((n, p) => n + p.created, 0),
    resolved: this.points().reduce((n, p) => n + p.resolved, 0),
  }));
  protected readonly ariaLabel = computed(
    () => `Tickets per day: ${this.totals().created} created and ${this.totals().resolved} resolved over ${this.points().length} days`,
  );

  constructor() {
    effect(() => {
      const points = this.points();
      const labels = points.map((p) => new Date(`${p.day}T00:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }));
      const datasets = SERIES.map((s) => ({
        label: s.label,
        data: points.map((p) => p[s.key]),
        borderColor: s.color,
        backgroundColor: s.color,
        borderWidth: 2,
        borderCapStyle: 'round' as const,
        borderJoinStyle: 'round' as const,
        // Monotone curves never overshoot, so a daily count can't dip below zero between points.
        cubicInterpolationMode: 'monotone' as const,
        tension: 0.3,
        pointRadius: 0,
        pointHoverRadius: 5,
        pointHoverBorderWidth: 2,
        pointHoverBorderColor: '#ffffff',
        pointHitRadius: 12,
      }));
      if (this.chart) {
        this.chart.data.labels = labels;
        this.chart.data.datasets = datasets;
        this.chart.update('none');
        return;
      }
      const config: ChartConfiguration<'line'> = {
        type: 'line',
        data: { labels, datasets },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          animation: false,
          interaction: { mode: 'index', intersect: false },
          scales: {
            x: {
              grid: { display: false },
              border: { color: AXIS },
              ticks: { color: INK_SECONDARY, maxRotation: 0, autoSkipPadding: 16, font: { size: 11 } },
            },
            y: {
              beginAtZero: true,
              grid: { color: GRID, lineWidth: 1 },
              border: { display: false },
              ticks: { color: INK_SECONDARY, precision: 0, font: { size: 11 } },
            },
          },
          plugins: {
            tooltip: {
              backgroundColor: '#191919',
              padding: 10,
              boxPadding: 4,
              usePointStyle: true,
              titleFont: { weight: 'normal' },
            },
          },
        },
      };
      this.chart = new Chart(this.canvas().nativeElement, config);
    });
    inject(DestroyRef).onDestroy(() => this.chart?.destroy());
  }
}
