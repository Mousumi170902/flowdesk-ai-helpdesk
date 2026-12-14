import type { Server } from 'socket.io';

/** Every agent, manager and admin joins this room. */
export const STAFF_ROOM = 'staff';
/** Each signed-in user joins their own room, so pushes reach all their tabs. */
export const userRoom = (userId: string) => `user:${userId}`;

/**
 * Thin facade over the Socket.IO server so the rest of the code can publish
 * events without knowing whether a socket server is running (it is not in
 * scripts or most tests).
 */
let io: Server | null = null;

export const hub = {
  attach(server: Server | null) {
    io = server;
  },
  /** Emits once per socket even when a socket is in several of the rooms. */
  emit(rooms: string[], event: string, data: unknown) {
    if (io && rooms.length) io.to(rooms).emit(event, data);
  },
};
