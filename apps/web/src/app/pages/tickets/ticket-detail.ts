import { Component, computed, DestroyRef, effect, ElementRef, inject, input, signal, untracked, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { Download, LoaderCircle, Lock, LucideAngularModule, Paperclip, Send, Sparkles, TriangleAlert } from 'lucide-angular';
import { debounceTime, filter } from 'rxjs';
import { ApiService, errorMessage, saveBlob } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import {
  ACTION_LABEL,
  ACTION_STYLE,
  CATEGORY_LABEL,
  Clock,
  formatDateTime,
  NOTE_REQUIRED,
  PRIORITY_LABEL,
  ROLE_LABEL,
  timeAgo,
} from '../../core/format';
import { CATEGORIES, PRIORITIES, type Assignee, type Attachment, type Category, type Priority, type TicketAction, type TicketDetail } from '../../core/models';
import { RealtimeService } from '../../core/realtime.service';
import { ToastService } from '../../core/toast.service';
import { Avatar, PriorityLabel, SlaBadge, StatusBadge } from '../../shared/badges';
import { buildTimeline } from './timeline';

@Component({
  selector: 'app-ticket-detail-page',
  imports: [FormsModule, RouterLink, LucideAngularModule, StatusBadge, PriorityLabel, SlaBadge, Avatar],
  template: `
    @if (detail(); as d) {
      <div class="mb-6">
        <a routerLink="/tickets" class="text-sm text-slate-500 hover:text-slate-700">← Tickets</a>
        <div class="mt-2 flex flex-wrap items-start justify-between gap-4">
          <div class="min-w-0">
            <div class="flex flex-wrap items-center gap-2">
              <span class="font-mono text-sm text-slate-500">{{ d.ticket.code }}</span>
              <app-status-badge [status]="d.ticket.status" />
              <app-priority [priority]="d.ticket.priority" />
            </div>
            @if (editing()) {
              <input class="input mt-2 text-lg font-semibold" [(ngModel)]="draftTitle" maxlength="150" aria-label="Title" />
            } @else {
              <h1 class="mt-1 text-2xl font-semibold tracking-tight">{{ d.ticket.title }}</h1>
            }
            <p class="mt-1 text-sm text-slate-500">Raised by {{ d.ticket.requesterName }} · {{ ago(d.ticket.createdAt) }}</p>
          </div>
          <div class="flex flex-wrap gap-2">
            @for (action of d.allowedActions; track action) {
              <button type="button" [class]="buttonClass(action)" [disabled]="busy()" (click)="run(action)">{{ actionLabels[action] }}</button>
            }
          </div>
        </div>
      </div>

      @if (d.ticket.slaBreached && isOpen()) {
        <p class="mb-4 flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-4 py-2.5 text-sm text-rose-800">
          <lucide-icon [img]="icons.TriangleAlert" class="size-4" /> This ticket is past its SLA deadline ({{ formatDate(d.ticket.slaDueAt) }}).
        </p>
      }

      <div class="grid gap-6 lg:grid-cols-3">
        <div class="space-y-6 lg:col-span-2">
          <section class="card p-6">
            <div class="mb-3 flex items-center justify-between">
              <h2 class="card-title">Description</h2>
              @if (d.permissions.editDetails && !editing()) {
                <button type="button" class="text-xs font-medium text-brand-700 hover:underline" (click)="startEdit()">Edit</button>
              }
            </div>
            @if (editing()) {
              <textarea class="input" rows="6" [(ngModel)]="draftDescription" maxlength="5000" aria-label="Description"></textarea>
              <div class="mt-3 flex justify-end gap-2">
                <button type="button" class="btn-secondary btn-sm" (click)="editing.set(false)">Cancel</button>
                <button type="button" class="btn-primary btn-sm" [disabled]="busy()" (click)="saveEdit()">Save</button>
              </div>
            } @else {
              <p class="text-sm leading-relaxed whitespace-pre-line text-slate-700">{{ d.ticket.description }}</p>
            }
          </section>

          @if (auth.isStaff() && (d.ticket.aiSummary || d.ticket.aiSuggestedReply)) {
            <section class="card border-violet-200 bg-violet-50/40 p-6">
              <h2 class="card-title flex items-center gap-2">
                <lucide-icon [img]="icons.Sparkles" class="size-4 text-violet-600" /> Triage notes
                <span class="text-xs font-normal text-slate-500">{{ d.ticket.triagedBy === 'ai' ? 'by Claude' : d.ticket.triagedBy === 'rules' ? 'by keyword rules' : 'set manually' }}</span>
              </h2>
              @if (d.ticket.aiSummary) {
                <p class="mt-3 text-sm text-slate-700"><span class="font-medium">Summary:</span> {{ d.ticket.aiSummary }}</p>
              }
              @if (d.ticket.aiSuggestedReply && d.permissions.comment) {
                <div class="mt-3 rounded-lg border border-violet-100 bg-white p-3 text-sm text-slate-700">{{ d.ticket.aiSuggestedReply }}</div>
                <button type="button" class="btn-secondary btn-sm mt-3" (click)="useSuggestedReply()">Use as reply</button>
              }
            </section>
          }

          <section class="card p-6">
            <h2 class="card-title mb-5">Activity</h2>
            <ol class="space-y-5">
              @for (item of timeline(); track item.key) {
                @if (item.kind === 'comment') {
                  <li class="flex gap-3">
                    <app-avatar [name]="item.comment.authorName" />
                    <div class="min-w-0 flex-1 rounded-xl border p-4" [class]="item.comment.isInternal ? 'border-amber-200 bg-amber-50' : 'border-slate-200 bg-white'">
                      <p class="flex flex-wrap items-center gap-x-2 text-sm">
                        <span class="font-medium">{{ item.comment.authorName }}</span>
                        <span class="text-xs text-slate-500">{{ roleLabels[item.comment.authorRole] }}</span>
                        @if (item.comment.isInternal) {
                          <span class="inline-flex items-center gap-1 text-xs font-medium text-amber-800"><lucide-icon [img]="icons.Lock" class="size-3" /> Internal note</span>
                        }
                        <span class="ml-auto text-xs text-slate-400" [title]="formatDate(item.at)">{{ ago(item.at) }}</span>
                      </p>
                      <p class="mt-2 text-sm leading-relaxed whitespace-pre-line text-slate-700">{{ item.comment.body }}</p>
                    </div>
                  </li>
                } @else {
                  <li class="flex items-center gap-3 pl-2.5 text-sm text-slate-500">
                    <span class="size-3 shrink-0 rounded-full border-2 border-slate-300 bg-white" aria-hidden="true"></span>
                    <span>
                      <span class="font-medium text-slate-700">{{ item.event.actorName ?? 'FlowDesk' }}</span> {{ item.text }}
                      @if (item.event.note && item.event.type !== 'created') {
                        <span class="text-slate-600"> · “{{ item.event.note }}”</span>
                      }
                      <span class="text-xs text-slate-400" [title]="formatDate(item.at)"> · {{ ago(item.at) }}</span>
                    </span>
                  </li>
                }
              }
            </ol>

            @if (d.permissions.comment) {
              <form class="mt-6 border-t border-slate-100 pt-5" (ngSubmit)="sendComment()">
                <label for="reply" class="sr-only">Reply</label>
                <textarea
                  #replyBox
                  id="reply"
                  name="reply"
                  rows="3"
                  class="input"
                  [class.bg-amber-50]="internal"
                  [(ngModel)]="reply"
                  [placeholder]="internal ? 'Internal note: only staff can see this' : 'Write a reply…'"
                  maxlength="5000"
                ></textarea>
                <div class="mt-3 flex items-center justify-between gap-3">
                  @if (d.permissions.internalNote) {
                    <label class="inline-flex items-center gap-2 text-sm text-slate-600">
                      <input type="checkbox" name="internal" class="size-4 rounded border-slate-300" [(ngModel)]="internal" />
                      <lucide-icon [img]="icons.Lock" class="size-3.5" /> Internal note
                    </label>
                  } @else {
                    <span></span>
                  }
                  <button type="submit" class="btn-primary" [disabled]="busy() || !reply.trim()">
                    <lucide-icon [img]="icons.Send" class="size-4" /> {{ internal ? 'Add note' : 'Send reply' }}
                  </button>
                </div>
              </form>
            }
          </section>
        </div>

        <aside class="space-y-6">
          <section class="card p-5">
            <h2 class="card-title mb-4">Details</h2>
            <dl class="space-y-3.5 text-sm">
              <div class="flex items-center justify-between gap-3">
                <dt class="text-slate-500">Priority</dt>
                <dd>
                  @if (d.permissions.triage) {
                    <select class="input py-1" [ngModel]="d.ticket.priority" (ngModelChange)="update({ priority: $event })" aria-label="Priority">
                      @for (p of priorities; track p) {
                        <option [value]="p">{{ priorityLabels[p] }}</option>
                      }
                    </select>
                  } @else {
                    <app-priority [priority]="d.ticket.priority" />
                  }
                </dd>
              </div>
              <div class="flex items-center justify-between gap-3">
                <dt class="text-slate-500">Category</dt>
                <dd>
                  @if (d.permissions.triage) {
                    <select class="input py-1" [ngModel]="d.ticket.category" (ngModelChange)="update({ category: $event })" aria-label="Category">
                      @for (c of categories; track c) {
                        <option [value]="c">{{ categoryLabels[c] }}</option>
                      }
                    </select>
                  } @else {
                    {{ categoryLabels[d.ticket.category] }}
                  }
                </dd>
              </div>
              <div class="flex items-center justify-between gap-3">
                <dt class="text-slate-500">Assignee</dt>
                <dd class="min-w-0">
                  @if (d.permissions.assign) {
                    <select class="input py-1" [ngModel]="d.ticket.assigneeId ?? ''" (ngModelChange)="assign($event)" aria-label="Assignee">
                      <option value="">Unassigned</option>
                      @for (a of assignees(); track a.id) {
                        <option [value]="a.id">{{ a.name }} ({{ a.openTickets }} open)</option>
                      }
                    </select>
                  } @else if (d.ticket.assigneeName) {
                    <span class="flex items-center gap-2"><app-avatar [name]="d.ticket.assigneeName" size="sm" [online]="isOnline(d.ticket.assigneeId)" />{{ d.ticket.assigneeName }}</span>
                  } @else {
                    <span class="text-slate-400">Unassigned</span>
                  }
                </dd>
              </div>
              <div class="flex justify-between gap-3"><dt class="text-slate-500">Requester</dt><dd>{{ d.ticket.requesterName }}</dd></div>
              @if (d.ticket.approvedByName) {
                <div class="flex justify-between gap-3">
                  <dt class="text-slate-500">{{ d.ticket.status === 'rejected' ? 'Rejected by' : 'Approved by' }}</dt>
                  <dd class="text-right">{{ d.ticket.approvedByName }}</dd>
                </div>
              }
              <div class="border-t border-slate-100 pt-3.5"></div>
              <div class="flex justify-between gap-3"><dt class="text-slate-500">SLA</dt><dd><app-sla [ticket]="d.ticket" /></dd></div>
              <div class="flex justify-between gap-3"><dt class="text-slate-500">Due</dt><dd>{{ formatDate(d.ticket.slaDueAt) }}</dd></div>
              <div class="flex justify-between gap-3"><dt class="text-slate-500">First response</dt><dd>{{ formatDate(d.ticket.firstResponseAt) }}</dd></div>
              <div class="flex justify-between gap-3"><dt class="text-slate-500">Resolved</dt><dd>{{ formatDate(d.ticket.resolvedAt) }}</dd></div>
              <div class="flex justify-between gap-3"><dt class="text-slate-500">Created</dt><dd>{{ formatDate(d.ticket.createdAt) }}</dd></div>
            </dl>
            @if (isOpen()) {
              <div class="mt-4">
                <div class="h-1.5 overflow-hidden rounded-full bg-slate-100" role="progressbar" [attr.aria-valuenow]="min(slaUsed(), 100)" aria-valuemin="0" aria-valuemax="100" aria-label="SLA time used">
                  <div class="h-full rounded-full" [class]="slaUsed() >= 100 ? 'bg-rose-500' : slaUsed() >= 75 ? 'bg-amber-500' : 'bg-emerald-500'" [style.width.%]="min(slaUsed(), 100)"></div>
                </div>
                <p class="mt-1.5 text-xs text-slate-500">{{ slaUsed() >= 100 ? 'All of the SLA time is used up' : slaUsed() + '% of the SLA time used' }}</p>
              </div>
            }
          </section>

          <section class="card p-5">
            <h2 class="card-title mb-3">Attachments</h2>
            <ul class="space-y-2">
              @for (a of d.attachments; track a.id) {
                <li class="flex items-center gap-2 text-sm">
                  <lucide-icon [img]="icons.Paperclip" class="size-4 shrink-0 text-slate-400" />
                  <span class="min-w-0 flex-1 truncate" [title]="a.name">{{ a.name }}</span>
                  <span class="text-xs text-slate-400">{{ kb(a.size) }}</span>
                  <button type="button" class="rounded p-1 text-slate-500 hover:bg-slate-100" (click)="download(a)" [attr.aria-label]="'Download ' + a.name">
                    <lucide-icon [img]="icons.Download" class="size-4" />
                  </button>
                </li>
              } @empty {
                <li class="text-sm text-slate-500">No files yet.</li>
              }
            </ul>
            @if (d.permissions.comment) {
              <label class="btn-secondary btn-sm mt-4 w-full cursor-pointer">
                @if (uploading()) {
                  <lucide-icon [img]="icons.LoaderCircle" class="size-4 animate-spin" /> Uploading…
                } @else {
                  <lucide-icon [img]="icons.Paperclip" class="size-4" /> Attach a file
                }
                <input type="file" class="sr-only" accept="image/*,.pdf,.txt,.csv,.docx,.xlsx" (change)="upload($event)" [disabled]="uploading()" />
              </label>
            }
          </section>
        </aside>
      </div>

      <dialog #noteDialog class="m-auto w-full max-w-md rounded-xl border border-slate-200 p-0 shadow-xl backdrop:bg-slate-900/40">
        <form class="p-6" (ngSubmit)="confirmNote()">
          <h2 class="text-lg font-semibold">{{ pendingAction() ? actionLabels[pendingAction()!] : '' }}</h2>
          <p class="mt-1 muted">{{ notePrompt() }}</p>
          <textarea name="note" rows="4" class="input mt-4" [(ngModel)]="note" maxlength="1000" required aria-label="Note"></textarea>
          <div class="mt-4 flex justify-end gap-2">
            <button type="button" class="btn-secondary" (click)="noteDialog.close()">Cancel</button>
            <button type="submit" class="btn-primary" [disabled]="!note.trim() || busy()">{{ pendingAction() ? actionLabels[pendingAction()!] : '' }}</button>
          </div>
        </form>
      </dialog>
    } @else if (notFound()) {
      <div class="card mx-auto max-w-md p-10 text-center">
        <h1 class="text-lg font-semibold">Ticket not found</h1>
        <p class="mt-2 muted">It may have been removed, or you do not have access to it.</p>
        <a routerLink="/tickets" class="btn-primary mt-6">Back to tickets</a>
      </div>
    } @else {
      <p class="flex items-center gap-2 text-sm text-slate-500"><lucide-icon [img]="icons.LoaderCircle" class="size-4 animate-spin" /> Loading ticket…</p>
    }
  `,
})
export class TicketDetailPage {
  /** From the route (:id) via component input binding. */
  readonly id = input.required<string>();

  protected readonly auth = inject(AuthService);
  private readonly api = inject(ApiService);
  private readonly toast = inject(ToastService);
  private readonly realtime = inject(RealtimeService);
  private readonly clock = inject(Clock);

  protected readonly detail = signal<TicketDetail | null>(null);
  protected readonly notFound = signal(false);
  protected readonly busy = signal(false);
  protected readonly uploading = signal(false);
  protected readonly editing = signal(false);
  protected readonly assignees = signal<Assignee[]>([]);
  protected readonly pendingAction = signal<TicketAction | null>(null);
  protected readonly noteDialog = viewChild.required<ElementRef<HTMLDialogElement>>('noteDialog');
  private readonly replyBox = viewChild<ElementRef<HTMLTextAreaElement>>('replyBox');

  protected reply = '';
  protected internal = false;
  protected note = '';
  protected draftTitle = '';
  protected draftDescription = '';

  protected readonly actionLabels = ACTION_LABEL;
  protected readonly priorityLabels = PRIORITY_LABEL;
  protected readonly categoryLabels = CATEGORY_LABEL;
  protected readonly roleLabels = ROLE_LABEL;
  protected readonly priorities = PRIORITIES;
  protected readonly categories = CATEGORIES;
  protected readonly icons = { Download, LoaderCircle, Lock, Paperclip, Send, Sparkles, TriangleAlert };
  protected readonly min = Math.min;
  protected readonly ago = (iso: string) => timeAgo(iso, this.clock.now());
  protected readonly formatDate = formatDateTime;

  protected readonly timeline = computed(() => {
    const d = this.detail();
    return d ? buildTimeline(d.comments, d.events) : [];
  });
  protected readonly isOpen = computed(() => ['new', 'pending_approval', 'approved', 'in_progress', 'on_hold'].includes(this.detail()?.ticket.status ?? ''));
  protected readonly slaUsed = computed(() => {
    const t = this.detail()?.ticket;
    if (!t) return 0;
    const start = Date.parse(t.createdAt);
    return Math.round(((this.clock.now() - start) / (Date.parse(t.slaDueAt) - start)) * 100);
  });
  protected readonly notePrompt = computed(() => {
    switch (this.pendingAction()) {
      case 'reject':
        return 'Tell the requester why this request was rejected.';
      case 'hold':
        return 'What are you waiting for? The requester will see this.';
      case 'reopen':
        return 'What is still not working?';
      default:
        return '';
    }
  });

  constructor() {
    effect(() => {
      const id = this.id();
      untracked(() => {
        this.detail.set(null);
        this.notFound.set(false);
        this.load(id);
      });
    });
    effect(() => {
      if (this.detail()?.permissions.assign && !untracked(this.assignees).length) {
        this.api.assignees().subscribe((a) => this.assignees.set(a));
      }
    });
    // Someone else changed this ticket: refresh it in place.
    this.realtime.ticketChanges
      .pipe(
        filter((c) => c.id === this.id()),
        debounceTime(300),
        takeUntilDestroyed(inject(DestroyRef)),
      )
      .subscribe(() => this.load(this.id()));
  }

  protected isOnline(id: string | null) {
    return !!id && this.realtime.onlineStaff().includes(id);
  }

  protected buttonClass(action: TicketAction) {
    return { primary: 'btn-primary', secondary: 'btn-secondary', danger: 'btn-danger' }[ACTION_STYLE[action]];
  }

  protected run(action: TicketAction) {
    if (NOTE_REQUIRED.includes(action)) {
      this.pendingAction.set(action);
      this.note = '';
      this.noteDialog().nativeElement.showModal();
      return;
    }
    if (action === 'cancel' && !confirm('Cancel this request? It will be closed.')) return;
    this.transition(action);
  }

  protected confirmNote() {
    const action = this.pendingAction();
    if (!action || !this.note.trim()) return;
    this.noteDialog().nativeElement.close();
    this.transition(action, this.note.trim());
  }

  protected startEdit() {
    const t = this.detail()!.ticket;
    this.draftTitle = t.title;
    this.draftDescription = t.description;
    this.editing.set(true);
  }

  protected saveEdit() {
    this.update({ title: this.draftTitle.trim(), description: this.draftDescription.trim() }, () => this.editing.set(false));
  }

  protected update(patch: { title?: string; description?: string; priority?: Priority; category?: Category }, done?: () => void) {
    this.busy.set(true);
    this.api.updateTicket(this.id(), patch).subscribe({
      next: () => {
        done?.();
        this.load(this.id());
      },
      error: (e: unknown) => {
        this.busy.set(false);
        this.toast.error('Could not save', errorMessage(e));
        this.load(this.id());
      },
    });
  }

  protected assign(assigneeId: string) {
    this.busy.set(true);
    this.api.assign(this.id(), assigneeId || null).subscribe({
      next: (t) => {
        this.toast.success(t.assigneeName ? `Assigned to ${t.assigneeName}` : 'Unassigned');
        this.load(this.id());
      },
      error: (e: unknown) => {
        this.busy.set(false);
        this.toast.error('Could not assign', errorMessage(e));
      },
    });
  }

  protected useSuggestedReply() {
    this.reply = this.detail()?.ticket.aiSuggestedReply ?? '';
    this.internal = false;
    this.replyBox()?.nativeElement.focus();
  }

  protected sendComment() {
    const body = this.reply.trim();
    if (!body) return;
    this.busy.set(true);
    this.api.comment(this.id(), body, this.internal).subscribe({
      next: () => {
        this.reply = '';
        this.internal = false;
        this.load(this.id());
      },
      error: (e: unknown) => {
        this.busy.set(false);
        this.toast.error('Could not send', errorMessage(e));
      },
    });
  }

  protected upload(event: Event) {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    this.uploading.set(true);
    this.api.upload(this.id(), file).subscribe({
      next: () => {
        this.uploading.set(false);
        this.load(this.id());
      },
      error: (e: unknown) => {
        this.uploading.set(false);
        this.toast.error('Upload failed', errorMessage(e));
      },
    });
  }

  protected download(a: Attachment) {
    this.api.downloadAttachment(a.id).subscribe({
      next: (blob) => saveBlob(blob, a.name),
      error: () => this.toast.error('Download failed'),
    });
  }

  protected kb(bytes: number) {
    return bytes < 1024 * 1024 ? `${Math.ceil(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  }

  private transition(action: TicketAction, note?: string) {
    this.busy.set(true);
    this.api.transition(this.id(), action, note).subscribe({
      next: () => this.load(this.id()),
      error: (e: unknown) => {
        this.busy.set(false);
        this.toast.error(`Could not ${ACTION_LABEL[action].toLowerCase()}`, errorMessage(e));
      },
    });
  }

  private load(id: string) {
    this.api.ticket(id).subscribe({
      next: (d) => {
        this.detail.set(d);
        this.busy.set(false);
      },
      error: (e: { status?: number }) => {
        this.busy.set(false);
        if (e.status === 404 || e.status === 400) this.notFound.set(true);
        else this.toast.error('Could not load the ticket', errorMessage(e));
      },
    });
  }
}
