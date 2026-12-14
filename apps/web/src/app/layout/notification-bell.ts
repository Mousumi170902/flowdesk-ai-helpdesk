import { Component, ElementRef, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { Bell, BellRing, LucideAngularModule } from 'lucide-angular';
import { timeAgo } from '../core/format';
import type { AppNotification } from '../core/models';
import { NotificationsService } from '../core/notifications.service';

@Component({
  selector: 'app-notification-bell',
  imports: [LucideAngularModule],
  host: { class: 'relative', '(document:click)': 'onDocumentClick($event)', '(document:keydown.escape)': 'open.set(false)' },
  template: `
    <button
      type="button"
      class="relative rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-700"
      [attr.aria-label]="'Notifications, ' + service.unread() + ' unread'"
      [attr.aria-expanded]="open()"
      (click)="open.set(!open())"
    >
      <lucide-icon [img]="service.unread() ? icons.BellRing : icons.Bell" class="size-5" />
      @if (service.unread()) {
        <span class="absolute top-1 right-1 inline-flex min-w-4 items-center justify-center rounded-full bg-rose-600 px-1 text-[10px] font-semibold text-white">
          {{ service.unread() > 9 ? '9+' : service.unread() }}
        </span>
      }
    </button>
    @if (open()) {
      <div class="absolute right-0 z-40 mt-2 w-80 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl sm:w-96">
        <div class="flex items-center justify-between border-b border-slate-100 px-4 py-3">
          <p class="text-sm font-semibold">Notifications</p>
          @if (service.unread()) {
            <button type="button" class="text-xs font-medium text-brand-700 hover:underline" (click)="service.markAllRead()">Mark all read</button>
          }
        </div>
        <ul class="max-h-96 divide-y divide-slate-100 overflow-y-auto">
          @for (n of service.items(); track n.id) {
            <li>
              <button type="button" class="flex w-full gap-3 px-4 py-3 text-left hover:bg-slate-50" (click)="openNotification(n)">
                <span class="mt-1.5 size-2 shrink-0 rounded-full" [class]="n.readAt ? 'bg-transparent' : 'bg-brand-600'" aria-hidden="true"></span>
                <span class="min-w-0 flex-1">
                  <span class="block text-sm" [class.font-medium]="!n.readAt">{{ n.title }}</span>
                  <span class="block truncate text-sm text-slate-500">{{ n.body }}</span>
                  <span class="mt-0.5 block text-xs text-slate-400">{{ ago(n.createdAt) }}</span>
                </span>
              </button>
            </li>
          } @empty {
            <li class="px-4 py-10 text-center text-sm text-slate-500">You're all caught up.</li>
          }
        </ul>
      </div>
    }
  `,
})
export class NotificationBell {
  protected readonly service = inject(NotificationsService);
  private readonly router = inject(Router);
  private readonly host = inject(ElementRef<HTMLElement>);
  protected readonly open = signal(false);
  protected readonly icons = { Bell, BellRing };
  protected readonly ago = (iso: string) => timeAgo(iso);

  protected openNotification(n: AppNotification) {
    this.service.markRead(n);
    this.open.set(false);
    if (n.ticketId) void this.router.navigate(['/tickets', n.ticketId]);
  }

  protected onDocumentClick(event: MouseEvent) {
    if (this.open() && !this.host.nativeElement.contains(event.target as Node)) this.open.set(false);
  }
}
