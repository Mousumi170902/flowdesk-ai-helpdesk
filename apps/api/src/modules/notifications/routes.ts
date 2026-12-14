import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne } from '../../db/pool.js';
import { notFound, parse } from '../../lib/errors.js';
import { IdParam } from '../../lib/schemas.js';
import { authenticate, currentUser } from '../../middleware/auth.js';
import { NOTIFICATION_COLUMNS, type Notification } from './service.js';

const ListQuery = z.object({
  unread: z.stringbool().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});

export const notificationsRouter = Router();
notificationsRouter.use(authenticate);

notificationsRouter.get('/', async (req, res) => {
  const { unread, limit } = parse(ListQuery, req.query);
  const userId = currentUser(req).id;
  const [items, counts] = await Promise.all([
    query<Notification>(
      `SELECT ${NOTIFICATION_COLUMNS} FROM notifications
       WHERE user_id = $1 ${unread ? 'AND read_at IS NULL' : ''}
       ORDER BY created_at DESC LIMIT $2`,
      [userId, limit],
    ),
    queryOne<{ unread: number }>(`SELECT count(*) AS unread FROM notifications WHERE user_id = $1 AND read_at IS NULL`, [
      userId,
    ]),
  ]);
  res.json({ items, unreadCount: counts?.unread ?? 0 });
});

notificationsRouter.post('/read-all', async (req, res) => {
  await query(`UPDATE notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL`, [currentUser(req).id]);
  res.status(204).end();
});

notificationsRouter.post('/:id/read', async (req, res) => {
  const { id } = parse(IdParam, req.params);
  // Scoped to the caller, so one user cannot touch another's notifications.
  const row = await queryOne<Notification>(
    `UPDATE notifications SET read_at = coalesce(read_at, now())
     WHERE id = $1 AND user_id = $2 RETURNING ${NOTIFICATION_COLUMNS}`,
    [id, currentUser(req).id],
  );
  if (!row) throw notFound('Notification');
  res.json({ notification: row });
});
