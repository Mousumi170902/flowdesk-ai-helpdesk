import { query, type Queryable } from '../../db/pool.js';
import type { Outbox } from '../../lib/outbox.js';
import { userRoom } from '../../realtime/hub.js';

export interface NotificationInput {
  userId: string;
  type: string;
  title: string;
  body: string;
  ticketId?: string | null;
}

export interface Notification {
  id: string;
  type: string;
  title: string;
  body: string;
  ticketId: string | null;
  readAt: string | null;
  createdAt: string;
}

export const NOTIFICATION_COLUMNS = `
  id, type, title, body, ticket_id AS "ticketId", read_at AS "readAt", created_at AS "createdAt"`;

/**
 * Stores notifications and queues a `notification:new` push for each one.
 * The person who caused the change (`actorId`) is never notified about it,
 * and a user gets at most one notification per call.
 */
export async function notify(db: Queryable, outbox: Outbox, inputs: NotificationInput[], actorId?: string) {
  const seen = new Set<string>();
  const rows = inputs.filter((n) => {
    if (n.userId === actorId || seen.has(n.userId)) return false;
    seen.add(n.userId);
    return true;
  });
  if (!rows.length) return;

  const created = await query<Notification & { userId: string }>(
    `INSERT INTO notifications (user_id, type, title, body, ticket_id)
     SELECT * FROM unnest($1::uuid[], $2::text[], $3::text[], $4::text[], $5::uuid[])
     RETURNING user_id AS "userId", ${NOTIFICATION_COLUMNS}`,
    [
      rows.map((n) => n.userId),
      rows.map((n) => n.type),
      rows.map((n) => n.title),
      rows.map((n) => n.body),
      rows.map((n) => n.ticketId ?? null),
    ],
    db,
  );
  for (const { userId, ...notification } of created) outbox.emit([userRoom(userId)], 'notification:new', notification);
}

/** Active managers and admins: the people who approve requests and watch SLAs. */
export async function managerIds(db: Queryable): Promise<string[]> {
  const rows = await query<{ id: string }>(
    `SELECT id FROM users WHERE role IN ('manager', 'admin') AND is_active`,
    [],
    db,
  );
  return rows.map((r) => r.id);
}

export async function agentIds(db: Queryable): Promise<string[]> {
  const rows = await query<{ id: string }>(`SELECT id FROM users WHERE role = 'agent' AND is_active`, [], db);
  return rows.map((r) => r.id);
}
