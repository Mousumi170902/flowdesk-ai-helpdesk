import { HttpClient } from '@angular/common/http';
import { DestroyRef, effect, inject, Injectable, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { AuthService } from './auth.service';
import type { AppNotification } from './models';
import { RealtimeService } from './realtime.service';
import { ToastService } from './toast.service';

/** The bell: latest notifications, the unread count, and a toast for each new one. */
@Injectable({ providedIn: 'root' })
export class NotificationsService {
  private readonly http = inject(HttpClient);
  private readonly toasts = inject(ToastService);

  readonly items = signal<AppNotification[]>([]);
  readonly unread = signal(0);

  constructor() {
    const auth = inject(AuthService);
    effect(() => {
      if (auth.userId()) this.load();
      else this.items.set([]);
    });
    inject(RealtimeService)
      .notifications.pipe(takeUntilDestroyed(inject(DestroyRef)))
      .subscribe((n) => {
        this.items.update((list) => [n, ...list].slice(0, 30));
        this.unread.update((count) => count + 1);
        this.toasts.show({ kind: 'info', title: n.title, body: n.body, link: n.ticketId ? `/tickets/${n.ticketId}` : undefined });
      });
  }

  load() {
    this.http.get<{ items: AppNotification[]; unreadCount: number }>('/api/notifications?limit=30').subscribe((r) => {
      this.items.set(r.items);
      this.unread.set(r.unreadCount);
    });
  }

  markRead(n: AppNotification) {
    if (n.readAt) return;
    const readAt = new Date().toISOString();
    this.items.update((list) => list.map((x) => (x.id === n.id ? { ...x, readAt } : x)));
    this.unread.update((count) => Math.max(0, count - 1));
    this.http.post(`/api/notifications/${n.id}/read`, {}).subscribe();
  }

  markAllRead() {
    const readAt = new Date().toISOString();
    this.items.update((list) => list.map((x) => ({ ...x, readAt: x.readAt ?? readAt })));
    this.unread.set(0);
    this.http.post('/api/notifications/read-all', {}).subscribe();
  }
}
