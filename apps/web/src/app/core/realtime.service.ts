import { effect, inject, Injectable, signal } from '@angular/core';
import { Subject } from 'rxjs';
import { io, type Socket } from 'socket.io-client';
import { AuthService } from './auth.service';
import type { AppNotification, TicketChange } from './models';

/**
 * One Socket.IO connection per signed-in tab. It authenticates with the
 * current access token on every (re)connect, and renews the token first if
 * the server turned the connection down because it had expired.
 */
@Injectable({ providedIn: 'root' })
export class RealtimeService {
  private readonly auth = inject(AuthService);
  private socket: Socket | null = null;

  readonly connected = signal(false);
  /** Staff currently online (sent to staff only). */
  readonly onlineStaff = signal<string[]>([]);
  readonly notifications = new Subject<AppNotification>();
  readonly ticketChanges = new Subject<TicketChange>();

  constructor() {
    effect(() => (this.auth.userId() ? this.connect() : this.disconnect()));
  }

  private connect() {
    if (this.socket) return;
    const socket = io({
      path: '/socket.io',
      transports: ['websocket'],
      auth: (send) => send({ token: this.auth.accessToken }),
    });
    socket.on('connect', () => this.connected.set(true));
    socket.on('disconnect', () => this.connected.set(false));
    socket.on('connect_error', (error) => {
      // The server rejects expired tokens in its handshake; Socket.IO does not
      // retry those by itself, so renew the token and reconnect.
      if (error.message === 'unauthorized') {
        this.auth.refresh().subscribe({ next: () => socket.connect(), error: () => this.auth.expire() });
      }
    });
    socket.on('notification:new', (n: AppNotification) => this.notifications.next(n));
    socket.on('ticket:changed', (c: TicketChange) => this.ticketChanges.next(c));
    socket.on('presence:update', (p: { online: string[] }) => this.onlineStaff.set(p.online));
    this.socket = socket;
  }

  private disconnect() {
    this.socket?.disconnect();
    this.socket = null;
    this.connected.set(false);
    this.onlineStaff.set([]);
  }
}
