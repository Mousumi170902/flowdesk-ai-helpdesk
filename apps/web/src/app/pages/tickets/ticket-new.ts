import { Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { LoaderCircle, LucideAngularModule, Paperclip, ShieldCheck, Sparkles, X } from 'lucide-angular';
import { catchError, concatMap, debounceTime, distinctUntilChanged, filter, from, map, of, switchMap, tap, toArray } from 'rxjs';
import { ApiService, errorMessage } from '../../core/api.service';
import { CATEGORY_LABEL, PRIORITY_LABEL } from '../../core/format';
import { CATEGORIES, PRIORITIES, type Category, type Priority, type TriageSuggestion } from '../../core/models';
import { ToastService } from '../../core/toast.service';
import { PriorityLabel } from '../../shared/badges';

const APPROVAL_CATEGORIES: Category[] = ['access', 'billing'];
const MAX_FILES = 3;

@Component({
  selector: 'app-ticket-new-page',
  imports: [ReactiveFormsModule, RouterLink, LucideAngularModule, PriorityLabel],
  template: `
    <div class="mb-6">
      <a routerLink="/tickets" class="text-sm text-slate-500 hover:text-slate-700">← Tickets</a>
      <h1 class="mt-2 text-2xl font-semibold tracking-tight">Raise a ticket</h1>
      <p class="mt-1 muted">Describe the problem. FlowDesk suggests a category and priority as you type.</p>
    </div>

    <div class="grid gap-6 lg:grid-cols-3">
      <form class="card space-y-5 p-6 lg:col-span-2" [formGroup]="form" (ngSubmit)="submit()">
        <div>
          <label class="label" for="title">Title</label>
          <input id="title" class="input" formControlName="title" placeholder="e.g. VPN disconnects every few minutes" maxlength="150" />
        </div>
        <div>
          <label class="label" for="description">Description</label>
          <textarea
            id="description"
            rows="7"
            class="input"
            formControlName="description"
            placeholder="What happened, since when, and what you have already tried."
            maxlength="5000"
          ></textarea>
          <p class="mt-1.5 text-xs text-slate-500">{{ form.controls.description.value.length }}/5000</p>
        </div>
        <div class="grid gap-4 sm:grid-cols-2">
          <div>
            <label class="label" for="category">Category</label>
            <select id="category" class="input" formControlName="category">
              <option value="">Let FlowDesk decide</option>
              @for (c of categories; track c) {
                <option [value]="c">{{ categoryLabels[c] }}</option>
              }
            </select>
          </div>
          <div>
            <label class="label" for="priority">Priority</label>
            <select id="priority" class="input" formControlName="priority">
              <option value="">Let FlowDesk decide</option>
              @for (p of priorities; track p) {
                <option [value]="p">{{ priorityLabels[p] }}</option>
              }
            </select>
          </div>
        </div>

        <div>
          <span class="label">Attachments <span class="font-normal text-slate-400">(optional, up to {{ maxFiles }})</span></span>
          <label class="flex cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed border-slate-300 px-4 py-4 text-sm text-slate-500 hover:border-brand-500 hover:text-brand-700">
            <lucide-icon [img]="icons.Paperclip" class="size-4" /> Add screenshots, logs or documents
            <input type="file" class="sr-only" multiple accept="image/*,.pdf,.txt,.csv,.docx,.xlsx" (change)="addFiles($event)" />
          </label>
          @if (files().length) {
            <ul class="mt-2 space-y-1">
              @for (f of files(); track f.name) {
                <li class="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-1.5 text-sm">
                  <span class="truncate">{{ f.name }} <span class="text-slate-400">· {{ kb(f.size) }}</span></span>
                  <button type="button" class="text-slate-400 hover:text-slate-700" (click)="removeFile(f)" [attr.aria-label]="'Remove ' + f.name">
                    <lucide-icon [img]="icons.X" class="size-4" />
                  </button>
                </li>
              }
            </ul>
          }
        </div>

        @if (needsApproval()) {
          <p class="flex items-start gap-2 rounded-lg bg-amber-50 px-3 py-2.5 text-sm text-amber-800">
            <lucide-icon [img]="icons.ShieldCheck" class="mt-0.5 size-4 shrink-0" />
            {{ categoryLabels[effectiveCategory()!] }} requests need a manager's approval before an agent starts work.
          </p>
        }
        @if (error()) {
          <p class="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700" role="alert">{{ error() }}</p>
        }
        <div class="flex justify-end gap-3">
          <a routerLink="/tickets" class="btn-secondary">Cancel</a>
          <button type="submit" class="btn-primary" [disabled]="busy()">
            @if (busy()) {
              <lucide-icon [img]="icons.LoaderCircle" class="size-4 animate-spin" />
            }
            Submit ticket
          </button>
        </div>
      </form>

      <aside class="space-y-4">
        <section class="card p-5" aria-live="polite">
          <h2 class="card-title flex items-center gap-2"><lucide-icon [img]="icons.Sparkles" class="size-4 text-violet-600" /> Smart triage</h2>
          @if (triaging()) {
            <p class="mt-3 flex items-center gap-2 text-sm text-slate-500"><lucide-icon [img]="icons.LoaderCircle" class="size-4 animate-spin" /> Reading your description…</p>
          } @else if (suggestion(); as s) {
            <dl class="mt-4 space-y-3 text-sm">
              <div class="flex justify-between"><dt class="text-slate-500">Category</dt><dd class="font-medium">{{ categoryLabels[s.category] }}</dd></div>
              <div class="flex justify-between"><dt class="text-slate-500">Priority</dt><dd><app-priority [priority]="s.priority" /></dd></div>
            </dl>
            <p class="mt-4 rounded-lg bg-slate-50 p-3 text-sm text-slate-600">{{ s.summary }}</p>
            <p class="mt-3 text-xs text-slate-500">
              {{ s.source === 'ai' ? 'Suggested by Claude.' : 'Suggested by keyword rules (the AI service is offline).' }}
            </p>
            @if (form.controls.category.value !== s.category || form.controls.priority.value !== s.priority) {
              <button type="button" class="btn-secondary btn-sm mt-3 w-full" (click)="apply(s)">Use these values</button>
            }
          } @else {
            <p class="mt-3 text-sm text-slate-500">Add a title and a short description to see a suggestion.</p>
          }
        </section>
        <section class="card p-5 text-sm text-slate-600">
          <h2 class="card-title mb-2">Response targets</h2>
          <ul class="space-y-1.5">
            <li class="flex justify-between"><app-priority priority="urgent" /><span>4 hours</span></li>
            <li class="flex justify-between"><app-priority priority="high" /><span>8 hours</span></li>
            <li class="flex justify-between"><app-priority priority="medium" /><span>24 hours</span></li>
            <li class="flex justify-between"><app-priority priority="low" /><span>3 days</span></li>
          </ul>
        </section>
      </aside>
    </div>
  `,
})
export class TicketNewPage {
  private readonly api = inject(ApiService);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);

  protected readonly form = inject(FormBuilder).nonNullable.group({
    title: ['', [Validators.required, Validators.minLength(5), Validators.maxLength(150)]],
    description: ['', [Validators.required, Validators.minLength(10), Validators.maxLength(5000)]],
    category: ['' as Category | ''],
    priority: ['' as Priority | ''],
  });
  protected readonly categories = CATEGORIES;
  protected readonly priorities = PRIORITIES;
  protected readonly categoryLabels = CATEGORY_LABEL;
  protected readonly priorityLabels = PRIORITY_LABEL;
  protected readonly maxFiles = MAX_FILES;
  protected readonly icons = { LoaderCircle, Paperclip, ShieldCheck, Sparkles, X };

  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly triaging = signal(false);
  protected readonly suggestion = signal<TriageSuggestion | null>(null);
  protected readonly files = signal<File[]>([]);

  private readonly chosenCategory = toSignal(this.form.controls.category.valueChanges, { initialValue: '' as Category | '' });
  protected readonly effectiveCategory = computed(() => this.chosenCategory() || this.suggestion()?.category || null);
  protected readonly needsApproval = computed(() => {
    const category = this.effectiveCategory();
    return !!category && APPROVAL_CATEGORIES.includes(category);
  });

  constructor() {
    // Ask for a suggestion once the user pauses typing, and only when the text changed.
    this.form.valueChanges
      .pipe(
        map(() => ({ title: this.form.controls.title.value.trim(), description: this.form.controls.description.value.trim() })),
        filter(({ title, description }) => title.length >= 5 && description.length >= 10),
        debounceTime(900),
        distinctUntilChanged((a, b) => a.title === b.title && a.description === b.description),
        tap(() => this.triaging.set(true)),
        switchMap(({ title, description }) => this.api.triagePreview(title, description).pipe(catchError(() => of(null)))),
        takeUntilDestroyed(inject(DestroyRef)),
      )
      .subscribe((s) => {
        this.triaging.set(false);
        if (s) this.suggestion.set(s);
      });
  }

  protected apply(s: TriageSuggestion) {
    this.form.patchValue({ category: s.category, priority: s.priority });
  }

  protected addFiles(event: Event) {
    const input = event.target as HTMLInputElement;
    const picked = Array.from(input.files ?? []);
    this.files.update((current) => [...current, ...picked].slice(0, MAX_FILES));
    input.value = '';
  }

  protected removeFile(file: File) {
    this.files.update((current) => current.filter((f) => f !== file));
  }

  protected kb(bytes: number) {
    return bytes < 1024 * 1024 ? `${Math.ceil(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  }

  protected submit() {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      this.error.set('Add a title (5+ characters) and a description (10+ characters).');
      return;
    }
    this.busy.set(true);
    this.error.set('');
    const { title, description, category, priority } = this.form.getRawValue();
    this.api
      .createTicket({ title, description, category: category || undefined, priority: priority || undefined })
      .pipe(
        // Upload attachments one by one after the ticket exists; a failed upload does not lose the ticket.
        switchMap((ticket) =>
          from(this.files()).pipe(
            concatMap((file) => this.api.upload(ticket.id, file).pipe(catchError(() => (this.toast.error(`Could not upload ${file.name}`), of(null))))),
            toArray(),
            map(() => ticket),
          ),
        ),
      )
      .subscribe({
        next: (ticket) => {
          this.toast.success(`${ticket.code} created`, ticket.status === 'pending_approval' ? 'Sent to a manager for approval.' : 'An agent will pick it up shortly.');
          void this.router.navigate(['/tickets', ticket.id]);
        },
        error: (e: unknown) => {
          this.error.set(errorMessage(e));
          this.busy.set(false);
        },
      });
  }
}
