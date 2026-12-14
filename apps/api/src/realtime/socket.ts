import type { Server as HttpServer } from 'node:http';
import { Server } from 'socket.io';
import { config } from '../config.js';
import { logger } from '../lib/logger.js';
import { verifyAccessToken } from '../lib/tokens.js';
import { isStaff, type AuthUser } from '../types.js';
import { hub, STAFF_ROOM, userRoom } from './hub.js';

/**
 * Socket.IO server. Clients authenticate with the same access token as the
 * REST API (`io(url, { auth: { token } })`) and are placed in rooms:
 * their own `user:<id>` room, plus `staff` for agents, managers and admins.
 *
 * Events sent to clients:
 * - `notification:new`  a notification for this user
 * - `ticket:changed`    { id, code, status, kind }: refetch lists and that ticket
 * - `presence:update`   { online: userId[] } staff currently connected (staff only)
 */
export function attachSocketServer(httpServer: HttpServer) {
  const io = new Server(httpServer, {
    path: '/socket.io',
    cors: { origin: config.CORS_ORIGIN.split(','), credentials: true },
  });

  // Connections per user, so a user with two tabs stays "online" until both close.
  const online = new Map<string, number>();
  const publishPresence = () => hub.emit([STAFF_ROOM], 'presence:update', { online: [...online.keys()] });

  io.use((socket, next) => {
    try {
      const token: unknown = socket.handshake.auth?.token;
      if (typeof token !== 'string') throw new Error('missing token');
      socket.data.user = verifyAccessToken(token);
      next();
    } catch {
      next(new Error('unauthorized'));
    }
  });

  io.on('connection', (socket) => {
    const user = socket.data.user as AuthUser;
    void socket.join(userRoom(user.id));
    if (!isStaff(user.role)) return;

    void socket.join(STAFF_ROOM);
    online.set(user.id, (online.get(user.id) ?? 0) + 1);
    publishPresence();
    socket.on('disconnect', () => {
      const left = (online.get(user.id) ?? 1) - 1;
      if (left > 0) online.set(user.id, left);
      else online.delete(user.id);
      publishPresence();
    });
  });

  hub.attach(io);
  logger.info('Realtime server ready');
  return io;
}
