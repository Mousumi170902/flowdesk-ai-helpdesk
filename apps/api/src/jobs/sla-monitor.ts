/**
 * Watches open tickets against their SLA deadline.
 * - At 75% of the allowed time: warn the assignee (or the managers when nobody
 *   has picked it up).
 * - At the deadline: tell the assignee and every manager, and log a timeline event.
 *
 * Each ticket is flagged in the same statement that selects it (with
 * SKIP LOCKED), so running several API instances never sends a warning twice.
 */
import { query } from '../db/pool.js';
import { logger } from '../lib/logger.js';
import { withOutbox } from '../lib/outbox.js';
import { STAFF_ROOM } from '../realtime/hub.js';
import { OPEN_STATUSES } from '../types.js';
import { managerIds, notify, type NotificationInput } from '../modules/notifications/service.js';

interface Flagged {
  id: string;
  code: string;
  title: string;
  status: string;
  assigneeId: string | null;
}

const flag = (column: 'sla_warning_sent_at' | 'sla_breach_sent_at', due: string) => `
  UPDATE tickets t SET ${column} = now()
  WHERE t.id IN (
    SELECT id FROM tickets
    WHERE status = ANY($1::ticket_status[]) AND ${column} IS NULL AND ${due}
    ORDER BY sla_due_at LIMIT 200
    FOR UPDATE SKIP LOCKED)
  RETURNING t.id, t.code, t.title, t.status, t.assignee_id AS "assigneeId"`;

const WARNING_DUE = `now() >= created_at + (sla_due_at - created_at) * 0.75 AND now() < sla_due_at`;
const BREACH_DUE = `now() >= sla_due_at`;

export async function runSlaCheck(): Promise<{ warned: number; breached: number }> {
  return withOutbox(async (db, outbox) => {
    const warned = await query<Flagged>(flag('sla_warning_sent_at', WARNING_DUE), [OPEN_STATUSES], db);
    const breached = await query<Flagged>(flag('sla_breach_sent_at', BREACH_DUE), [OPEN_STATUSES], db);
    if (!warned.length && !breached.length) return { warned: 0, breached: 0 };

    const managers = await managerIds(db);
    const notes: NotificationInput[] = [];
    for (const t of warned) {
      for (const userId of t.assigneeId ? [t.assigneeId] : managers) {
        notes.push({ userId, type: 'sla_warning', title: 'SLA deadline approaching', body: `${t.code} · ${t.title}`, ticketId: t.id });
      }
    }
    for (const t of breached) {
      await db.query(`INSERT INTO ticket_events (ticket_id, type, note) VALUES ($1, 'sla_breached', 'SLA deadline passed')`, [t.id]);
      for (const userId of new Set([...(t.assigneeId ? [t.assigneeId] : []), ...managers])) {
        notes.push({ userId, type: 'sla_breached', title: 'SLA breached', body: `${t.code} · ${t.title}`, ticketId: t.id });
      }
    }
    // notify() keeps one notification per user per call, so send ticket by ticket.
    for (const n of notes) await notify(db, outbox, [n]);
    for (const t of breached) outbox.emit([STAFF_ROOM], 'ticket:changed', { id: t.id, code: t.code, status: t.status, kind: 'sla_breached' });
    return { warned: warned.length, breached: breached.length };
  });
}

export function startSlaMonitor(intervalSeconds: number) {
  if (intervalSeconds <= 0) return () => {};
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const result = await runSlaCheck();
      if (result.warned || result.breached) logger.info(result, 'SLA check sent alerts');
    } catch (error) {
      logger.error({ err: error }, 'SLA check failed');
    } finally {
      running = false;
    }
  };
  const timer = setInterval(tick, intervalSeconds * 1000);
  timer.unref();
  void tick();
  return () => clearInterval(timer);
}
