import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Bot, FileDown, LoaderCircle, LucideAngularModule, Send, Sparkles } from 'lucide-angular';
import { ApiService, errorMessage, saveBlob } from '../../core/api.service';
import { PRIORITY_LABEL } from '../../core/format';
import type { AiStatus, AskAnswer, SlaRow } from '../../core/models';
import { ToastService } from '../../core/toast.service';

interface Exchange {
  question: string;
  answer?: AskAnswer;
  error?: string;
}

const EXAMPLES = [
  'Which category missed its SLA most often in the last 30 days?',
  'Average resolution time per agent this month',
  'How many urgent tickets were raised each week?',
  'Which requesters raised the most tickets?',
];

@Component({
  selector: 'app-insights-page',
  imports: [FormsModule, LucideAngularModule],
  template: `
    <div class="mb-6">
      <h1 class="text-2xl font-semibold tracking-tight">Insights</h1>
      <p class="mt-1 muted">Ask questions about your ticket data in plain English, or export it for Power BI and Excel.</p>
    </div>

    <div class="grid gap-6 lg:grid-cols-3">
      <section class="card flex flex-col p-6 lg:col-span-2">
        <h2 class="card-title flex items-center gap-2">
          <lucide-icon [img]="icons.Bot" class="size-4 text-violet-600" /> AI data analyst
          @if (status(); as s) {
            <span class="rounded-full px-2 py-0.5 text-xs font-medium" [class]="s.analyst ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'">
              {{ s.analyst ? 'Online · Claude' : 'Offline' }}
            </span>
          }
        </h2>
        <p class="mt-1 muted">
          Claude writes read-only SQL against the reporting views, runs it with a locked-down database role, and explains the result. The SQL it ran is shown with every answer.
        </p>

        @if (analystOff()) {
          <p class="mt-4 rounded-lg bg-slate-50 p-4 text-sm text-slate-600">
            The analyst is switched off on this server: it needs the AI service and an Anthropic API key, and the free live demo runs
            without them. Everything else on this page works.
          </p>
        }

        <div class="mt-5 flex-1 space-y-5">
          @for (x of history(); track $index) {
            <div class="flex justify-end"><p class="max-w-[85%] rounded-xl bg-brand-600 px-4 py-2.5 text-sm text-white">{{ x.question }}</p></div>
            @if (x.answer; as a) {
              <div class="rounded-xl border border-slate-200 p-4">
                <p class="text-sm leading-relaxed whitespace-pre-line text-slate-800">{{ a.answer }}</p>
                @if (a.table && a.table.rows.length) {
                  <div class="mt-4 max-h-72 overflow-auto rounded-lg border border-slate-200">
                    <table class="w-full text-sm">
                      <thead class="sticky top-0 bg-slate-50">
                        <tr>
                          @for (c of a.table.columns; track $index) {
                            <th class="table-head">{{ c }}</th>
                          }
                        </tr>
                      </thead>
                      <tbody class="divide-y divide-slate-100">
                        @for (row of a.table.rows; track $index) {
                          <tr>
                            @for (cell of row; track $index) {
                              <td class="num px-4 py-1.5">{{ cell ?? '—' }}</td>
                            }
                          </tr>
                        }
                      </tbody>
                    </table>
                  </div>
                }
                @if (a.queries.length) {
                  <details class="mt-3 text-sm">
                    <summary class="cursor-pointer text-xs font-medium text-slate-500 hover:text-slate-700">SQL used ({{ a.queries.length }})</summary>
                    @for (q of a.queries; track $index) {
                      <pre class="mt-2 overflow-x-auto rounded-lg bg-slate-900 p-3 text-xs text-slate-100">{{ q.sql }}</pre>
                      <p class="mt-1 text-xs text-slate-500">{{ q.rowCount }} rows</p>
                    }
                  </details>
                }
              </div>
            } @else if (x.error) {
              <p class="rounded-lg bg-rose-50 px-4 py-3 text-sm text-rose-700">{{ x.error }}</p>
            } @else {
              <p class="flex items-center gap-2 text-sm text-slate-500"><lucide-icon [img]="icons.LoaderCircle" class="size-4 animate-spin" /> Analysing…</p>
            }
          } @empty {
            @if (!analystOff()) {
              <div class="flex flex-wrap gap-2">
                @for (e of examples; track e) {
                  <button type="button" class="rounded-full border border-slate-200 px-3 py-1.5 text-left text-xs text-slate-600 hover:border-brand-500 hover:text-brand-700" (click)="ask(e)">{{ e }}</button>
                }
              </div>
            }
          }
        </div>

        <form class="mt-5 flex gap-2" (ngSubmit)="ask(question)">
          <input name="question" class="input" [(ngModel)]="question" [disabled]="analystOff()" placeholder="Ask about tickets, SLAs, agents, categories…" maxlength="500" aria-label="Question" />
          <button type="submit" class="btn-primary" [disabled]="analystOff() || asking() || question.trim().length < 5">
            <lucide-icon [img]="icons.Send" class="size-4" /> Ask
          </button>
        </form>
      </section>

      <div class="space-y-6">
        <section class="card p-6">
          <h2 class="card-title flex items-center gap-2"><lucide-icon [img]="icons.FileDown" class="size-4 text-slate-500" /> Export for Power BI / Excel</h2>
          <p class="mt-1 muted">One row per ticket with SLA, response and resolution times. In Power BI: Get data → Text/CSV.</p>
          <div class="mt-4 grid grid-cols-2 gap-3">
            <div><label class="label" for="from">From</label><input id="from" type="date" class="input" [(ngModel)]="from" /></div>
            <div><label class="label" for="to">To</label><input id="to" type="date" class="input" [(ngModel)]="to" /></div>
          </div>
          <button type="button" class="btn-secondary mt-4 w-full" [disabled]="exporting()" (click)="exportCsv()">
            @if (exporting()) {
              <lucide-icon [img]="icons.LoaderCircle" class="size-4 animate-spin" />
            }
            Download CSV
          </button>
        </section>

        <section class="card p-6">
          <h2 class="card-title">SLA met by priority</h2>
          <p class="mt-1 muted">All time, rejected tickets excluded.</p>
          <table class="mt-4 w-full text-sm">
            <thead>
              <tr class="border-b border-slate-100">
                <th class="pb-2 text-left text-xs font-medium text-slate-500">Priority</th>
                <th class="pb-2 text-right text-xs font-medium text-slate-500">Tickets</th>
                <th class="pb-2 text-right text-xs font-medium text-slate-500">Missed</th>
                <th class="pb-2 text-right text-xs font-medium text-slate-500">Met</th>
              </tr>
            </thead>
            <tbody>
              @for (row of sla(); track row.priority) {
                <tr class="border-b border-slate-50">
                  <td class="py-2">{{ priorityLabels[row.priority] }}</td>
                  <td class="num py-2 text-right">{{ row.total }}</td>
                  <td class="num py-2 text-right">{{ row.breached }}</td>
                  <td class="num py-2 text-right font-medium">{{ row.metPct ?? '—' }}%</td>
                </tr>
              }
            </tbody>
          </table>
        </section>
      </div>
    </div>
  `,
})
export class InsightsPage {
  private readonly api = inject(ApiService);
  private readonly toast = inject(ToastService);

  protected readonly status = signal<AiStatus | null>(null);
  // Only once the server has said so: until the status arrives the form stays usable.
  protected readonly analystOff = computed(() => this.status()?.analyst === false);
  protected readonly history = signal<Exchange[]>([]);
  protected readonly asking = signal(false);
  protected readonly exporting = signal(false);
  protected readonly sla = signal<SlaRow[]>([]);
  protected readonly examples = EXAMPLES;
  protected readonly priorityLabels = PRIORITY_LABEL;
  protected readonly icons = { Bot, FileDown, LoaderCircle, Send, Sparkles };
  protected question = '';
  protected from = '';
  protected to = '';

  constructor() {
    this.api.aiStatus().subscribe((s) => this.status.set(s));
    this.api.sla().subscribe((rows) => this.sla.set(rows));
  }

  protected ask(question: string) {
    const q = question.trim();
    if (q.length < 5 || this.asking()) return;
    this.question = '';
    this.asking.set(true);
    const index = this.history().length;
    this.history.update((h) => [...h, { question: q }]);
    const settle = (patch: Partial<Exchange>) => {
      this.history.update((h) => h.map((x, i) => (i === index ? { ...x, ...patch } : x)));
      this.asking.set(false);
    };
    this.api.ask(q).subscribe({
      next: (answer) => settle({ answer }),
      error: (e: unknown) => settle({ error: errorMessage(e, 'The analyst could not answer that.') }),
    });
  }

  protected exportCsv() {
    this.exporting.set(true);
    this.api.exportCsv(this.from || undefined, this.to || undefined).subscribe({
      next: (blob) => {
        saveBlob(blob, `flowdesk-tickets-${new Date().toISOString().slice(0, 10)}.csv`);
        this.exporting.set(false);
      },
      error: (e: unknown) => {
        this.exporting.set(false);
        this.toast.error('Export failed', errorMessage(e));
      },
    });
  }
}
