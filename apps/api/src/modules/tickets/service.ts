import { pool, query, queryOne, type Queryable } from '../../db/pool.js';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import { withOutbox, type Outbox } from '../../lib/outbox.js';
import { STAFF_ROOM, userRoom } from '../../realtime/hub.js';
import { isStaff, OPEN_STATUSES, type AuthUser, type Category, type Priority, type TicketStatus } from '../../types.js';
import { agentIds, managerIds, notify, type NotificationInput } from '../notifications/service.js';
import type { TriageResult } from './triage.js';
import {
  allowedActions,
  canAssign,
  canEditDetails,
  canTriage,
  canView,
  isClosedStatus,
  nextStatus,
  requiresApproval,
  SLA_HOURS,
  slaDueAt,
  type TicketAction,
} from './workflow.js';

export interface Ticket {
  id: string;
  number: number;
  code: string;
  title: string;
  description: string;
  category: Category;
  priority: Priority;
  status: TicketStatus;
  requesterId: string;
  requesterName: string;
  assigneeId: string | null;
  assigneeName: string | null;
  approvedById: string | null;
  approvedByName: string | null;
  decisionNote: string | null;
  slaDueAt: string;
  slaBreached: boolean;
  firstResponseAt: string | null;
  resolvedAt: string | null;
  closedAt: string | null;
  triagedBy: 'ai' | 'rules' | 'manual';
  aiSummary: string | null;
  aiSuggestedReply: string | null;
  createdAt: string;
  updatedAt: string;
}

const OPEN_SQL = `(${OPEN_STATUSES.map((s) => `'${s}'`).join(', ')})`;

// The same breach rule as the v_ticket_facts reporting view.
const SLA_BREACHED_SQL = `CASE
    WHEN t.resolved_at IS NOT NULL THEN t.resolved_at > t.sla_due_at
    WHEN t.status IN ('rejected', 'closed') THEN false
    ELSE now() > t.sla_due_at
  END`;

const TICKET_FROM = `
  FROM tickets t
  JOIN users r ON r.id = t.requester_id
  LEFT JOIN users a ON a.id = t.assignee_id
  LEFT JOIN users ap ON ap.id = t.approved_by`;

const TICKET_COLUMNS = `
  t.id, t.number, t.code, t.title, t.description, t.category, t.priority, t.status,
  t.requester_id AS "requesterId", r.name AS "requesterName",
  t.assignee_id AS "assigneeId", a.name AS "assigneeName",
  t.approved_by AS "approvedById", ap.name AS "approvedByName", t.decision_note AS "decisionNote",
  t.sla_due_at AS "slaDueAt", ${SLA_BREACHED_SQL} AS "slaBreached",
  t.first_response_at AS "firstResponseAt", t.resolved_at AS "resolvedAt", t.closed_at AS "closedAt",
  t.triaged_by AS "triagedBy", t.ai_summary AS "aiSummary", t.ai_suggested_reply AS "aiSuggestedReply",
  t.created_at AS "createdAt", t.updated_at AS "updatedAt"`;

/** The AI's draft reply is a tool for staff, not something the requester should see. */
function forViewer(ticket: Ticket, user: AuthUser): Ticket {
  return isStaff(user.role) ? ticket : { ...ticket, aiSuggestedReply: null };
}

async function findTicket(db: Queryable, id: string, lock = false) {
  return queryOne<Ticket>(`SELECT ${TICKET_COLUMNS} ${TICKET_FROM} WHERE t.id = $1 ${lock ? 'FOR UPDATE OF t' : ''}`, [id], db);
}

/** Loads a ticket the user may see. Hidden tickets look missing (404), not forbidden. */
async function loadVisible(db: Queryable, id: string, user: AuthUser, lock = false) {
  const ticket = await findTicket(db, id, lock);
  if (!ticket || !canView(ticket, user)) throw notFound('Ticket');
  return ticket;
}

async function recordEvent(
  db: Queryable,
  ticketId: string,
  actorId: string | null,
  type: string,
  from: string | null = null,
  to: string | null = null,
  note: string | null = null,
) {
  await db.query(
    `INSERT INTO ticket_events (ticket_id, actor_id, type, from_value, to_value, note) VALUES ($1, $2, $3, $4, $5, $6)`,
    [ticketId, actorId, type, from, to, note],
  );
}

/** Tells open dashboards and ticket pages to refresh. Internal changes go to staff only. */
function broadcast(outbox: Outbox, ticket: Pick<Ticket, 'id' | 'code' | 'status' | 'requesterId'>, kind: string, internal = false) {
  const rooms = internal ? [STAFF_ROOM] : [STAFF_ROOM, userRoom(ticket.requesterId)];
  outbox.emit(rooms, 'ticket:changed', { id: ticket.id, code: ticket.code, status: ticket.status, kind });
}

const label = (t: Pick<Ticket, 'code' | 'title'>) => `${t.code} · ${t.title}`;

// ---------------------------------------------------------------- queries

export interface TicketFilters {
  status?: TicketStatus[];
  priority?: Priority[];
  category?: Category[];
  assignee?: 'me' | 'unassigned' | string;
  requester?: 'me';
  breached?: boolean;
  q?: string;
  sort: 'newest' | 'oldest' | 'priority' | 'sla' | 'updated';
  page: number;
  pageSize: number;
}

const SORTS: Record<TicketFilters['sort'], string> = {
  newest: 't.created_at DESC',
  oldest: 't.created_at ASC',
  priority: 't.priority DESC, t.created_at ASC',
  sla: 't.sla_due_at ASC',
  updated: 't.updated_at DESC',
};

export async function listTickets(user: AuthUser, f: TicketFilters) {
  const where: string[] = [];
  const params: unknown[] = [];
  const bind = (value: unknown) => `$${params.push(value)}`;

  if (!isStaff(user.role) || f.requester === 'me') where.push(`t.requester_id = ${bind(user.id)}`);
  if (f.status?.length) where.push(`t.status = ANY(${bind(f.status)}::ticket_status[])`);
  if (f.priority?.length) where.push(`t.priority = ANY(${bind(f.priority)}::ticket_priority[])`);
  if (f.category?.length) where.push(`t.category = ANY(${bind(f.category)}::ticket_category[])`);
  if (f.assignee === 'unassigned') where.push('t.assignee_id IS NULL');
  else if (f.assignee) where.push(`t.assignee_id = ${bind(f.assignee === 'me' ? user.id : f.assignee)}`);
  if (f.breached !== undefined) where.push(`${f.breached ? '' : 'NOT '}(t.status IN ${OPEN_SQL} AND now() > t.sla_due_at)`);
  if (f.q) {
    const code = /^(?:FD-?)?(\d+)$/i.exec(f.q.trim());
    where.push(
      code
        ? `t.number = ${bind(Number(code[1]))}`
        : `(t.search @@ websearch_to_tsquery('english', ${bind(f.q)}) OR t.title ILIKE ${bind(`%${f.q.replace(/[\\%_]/g, '\\$&')}%`)})`,
    );
  }

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const countParams = [...params];
  const [items, totals] = await Promise.all([
    query<Ticket>(
      `SELECT ${TICKET_COLUMNS} ${TICKET_FROM} ${whereSql}
       ORDER BY ${SORTS[f.sort]}, t.id
       LIMIT ${bind(f.pageSize)} OFFSET ${bind((f.page - 1) * f.pageSize)}`,
      params,
    ),
    queryOne<{ total: number }>(`SELECT count(*) AS total FROM tickets t ${whereSql}`, countParams),
  ]);
  return { items: items.map((t) => forViewer(t, user)), total: totals?.total ?? 0, page: f.page, pageSize: f.pageSize };
}

/** Counts for the dashboard cards, scoped like the ticket list. */
export async function ticketStats(user: AuthUser) {
  const scoped = !isStaff(user.role);
  const rows = await query<{ status: TicketStatus; count: number; breached: number; mine: number }>(
    `SELECT t.status, count(*) AS count,
            count(*) FILTER (WHERE t.status IN ${OPEN_SQL} AND now() > t.sla_due_at) AS breached,
            count(*) FILTER (WHERE t.assignee_id = $1) AS mine
     FROM tickets t ${scoped ? 'WHERE t.requester_id = $1' : ''}
     GROUP BY t.status`,
    [user.id],
  );
  const byStatus = Object.fromEntries(rows.map((r) => [r.status, r.count])) as Partial<Record<TicketStatus, number>>;
  const open = rows.filter((r) => OPEN_STATUSES.includes(r.status));
  return {
    byStatus,
    total: rows.reduce((n, r) => n + r.count, 0),
    open: open.reduce((n, r) => n + r.count, 0),
    breached: rows.reduce((n, r) => n + r.breached, 0),
    assignedToMeOpen: open.reduce((n, r) => n + r.mine, 0),
  };
}

export async function getTicketDetail(id: string, user: AuthUser) {
  const ticket = await loadVisible(pool, id, user);
  const staff = isStaff(user.role);
  const [comments, attachments, events] = await Promise.all([
    query(
      `SELECT c.id, c.body, c.is_internal AS "isInternal", c.created_at AS "createdAt",
              c.author_id AS "authorId", u.name AS "authorName", u.role AS "authorRole"
       FROM ticket_comments c JOIN users u ON u.id = c.author_id
       WHERE c.ticket_id = $1 AND ($2 OR NOT c.is_internal)
       ORDER BY c.created_at, c.id`,
      [id, staff],
    ),
    query(
      `SELECT f.id, f.original_name AS "name", f.mime_type AS "mimeType", f.size_bytes AS "size",
              f.created_at AS "createdAt", u.name AS "uploadedBy"
       FROM ticket_attachments f JOIN users u ON u.id = f.uploaded_by
       WHERE f.ticket_id = $1 ORDER BY f.created_at`,
      [id],
    ),
    query(
      `SELECT e.id, e.type, e.from_value AS "from", e.to_value AS "to", e.note, e.created_at AS "createdAt",
              u.name AS "actorName"
       FROM ticket_events e LEFT JOIN users u ON u.id = e.actor_id
       WHERE e.ticket_id = $1 ORDER BY e.created_at, e.id`,
      [id],
    ),
  ]);
  return {
    ticket: forViewer(ticket, user),
    comments,
    attachments,
    events,
    allowedActions: allowedActions(ticket, user),
    permissions: {
      editDetails: canEditDetails(ticket, user) && !isClosedStatus(ticket.status),
      triage: canTriage(ticket, user) && !isClosedStatus(ticket.status),
      assign: canAssign(user) && !isClosedStatus(ticket.status),
      comment: !isClosedStatus(ticket.status),
      internalNote: staff,
    },
  };
}

// --------------------------------------------------------------- commands

export interface CreateTicketInput {
  title: string;
  description: string;
  category?: Category;
  priority?: Priority;
}

export async function createTicket(user: AuthUser, input: CreateTicketInput, suggestion: TriageResult) {
  const category = input.category ?? suggestion.category;
  const priority = input.priority ?? suggestion.priority;
  const triagedBy = input.category && input.priority ? 'manual' : suggestion.source;
  const status: TicketStatus = requiresApproval(category) ? 'pending_approval' : 'new';
  const createdAt = new Date();

  return withOutbox(async (db, outbox) => {
    const row = await queryOne<{ id: string }>(
      `INSERT INTO tickets (title, description, category, priority, status, requester_id, sla_due_at,
                            triaged_by, ai_summary, ai_suggested_reply, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
      [
        input.title,
        input.description,
        category,
        priority,
        status,
        user.id,
        slaDueAt(createdAt, priority),
        triagedBy,
        suggestion.summary,
        suggestion.suggestedReply,
        createdAt,
      ],
      db,
    );
    const ticket = (await findTicket(db, row!.id))!;
    await recordEvent(db, ticket.id, user.id, 'created', null, status, `Triaged by ${suggestion.source}`);

    const notes: NotificationInput[] = [];
    if (status === 'pending_approval') {
      for (const id of await managerIds(db)) {
        notes.push({ userId: id, type: 'approval_requested', title: 'Approval needed', body: label(ticket), ticketId: ticket.id });
      }
    } else if (priority === 'urgent') {
      for (const id of await agentIds(db)) {
        notes.push({ userId: id, type: 'urgent_ticket', title: 'Urgent ticket raised', body: label(ticket), ticketId: ticket.id });
      }
    }
    await notify(db, outbox, notes, user.id);
    broadcast(outbox, ticket, 'created');
    return forViewer(ticket, user);
  });
}

const ACTION_MESSAGES: Partial<Record<TicketAction, { to: 'requester' | 'assignee'; title: string }>> = {
  approve: { to: 'requester', title: 'Request approved' },
  reject: { to: 'requester', title: 'Request rejected' },
  start: { to: 'requester', title: 'Work started on your ticket' },
  hold: { to: 'requester', title: 'Ticket put on hold' },
  resume: { to: 'requester', title: 'Work resumed on your ticket' },
  resolve: { to: 'requester', title: 'Ticket resolved: please confirm' },
  reopen: { to: 'assignee', title: 'Ticket reopened' },
  close: { to: 'assignee', title: 'Ticket closed' },
  cancel: { to: 'assignee', title: 'Ticket cancelled by requester' },
};

export async function transitionTicket(id: string, user: AuthUser, action: TicketAction, note?: string) {
  return withOutbox(async (db, outbox) => {
    const before = await loadVisible(db, id, user, true);
    const status = nextStatus(before, user, action, note);
    const cleanNote = note?.trim() || null;

    const sets = ['status = $2'];
    const params: unknown[] = [id, status];
    const set = (column: string, value: unknown) => sets.push(`${column} = $${params.push(value)}`);
    switch (action) {
      case 'approve':
      case 'reject':
        set('approved_by', user.id);
        set('decision_note', cleanNote);
        break;
      case 'start':
        if (!before.assigneeId) set('assignee_id', user.id);
        sets.push('first_response_at = coalesce(first_response_at, now())');
        break;
      case 'resolve':
        sets.push('resolved_at = now()');
        break;
      case 'reopen':
        sets.push('resolved_at = NULL');
        break;
      case 'close':
      case 'cancel':
        sets.push('closed_at = now()');
        break;
    }
    await db.query(`UPDATE tickets SET ${sets.join(', ')} WHERE id = $1`, params);
    await recordEvent(db, id, user.id, 'status_changed', before.status, status, cleanNote);
    if (action === 'start' && !before.assigneeId) await recordEvent(db, id, user.id, 'assigned', null, user.name);

    const after = (await findTicket(db, id))!;
    const message = ACTION_MESSAGES[action];
    const recipient = message?.to === 'requester' ? after.requesterId : after.assigneeId;
    if (message && recipient) {
      const body = cleanNote ? `${label(after)}: ${cleanNote}` : label(after);
      await notify(db, outbox, [{ userId: recipient, type: `ticket_${action}`, title: message.title, body, ticketId: id }], user.id);
    }
    broadcast(outbox, after, action);
    return forViewer(after, user);
  });
}

export async function assignTicket(id: string, user: AuthUser, assigneeId: string | null) {
  if (!canAssign(user)) throw forbidden('Only managers can assign tickets');
  return withOutbox(async (db, outbox) => {
    const before = await loadVisible(db, id, user, true);
    if (isClosedStatus(before.status)) throw conflict('Closed tickets cannot be reassigned');
    if (before.assigneeId === assigneeId) return forViewer(before, user);

    let assigneeName: string | null = null;
    if (assigneeId) {
      const assignee = await queryOne<{ name: string }>(
        `SELECT name FROM users WHERE id = $1 AND is_active AND role IN ('agent', 'manager', 'admin')`,
        [assigneeId],
        db,
      );
      if (!assignee) throw badRequest('Tickets can only be assigned to active staff');
      assigneeName = assignee.name;
    }
    await db.query(`UPDATE tickets SET assignee_id = $2 WHERE id = $1`, [id, assigneeId]);
    await recordEvent(db, id, user.id, assigneeId ? 'assigned' : 'unassigned', before.assigneeName, assigneeName);

    const after = (await findTicket(db, id))!;
    if (assigneeId) {
      await notify(
        db,
        outbox,
        [{ userId: assigneeId, type: 'ticket_assigned', title: 'Ticket assigned to you', body: label(after), ticketId: id }],
        user.id,
      );
    }
    broadcast(outbox, after, 'assigned');
    return forViewer(after, user);
  });
}

export interface UpdateTicketInput {
  title?: string;
  description?: string;
  priority?: Priority;
  category?: Category;
}

export async function updateTicket(id: string, user: AuthUser, patch: UpdateTicketInput) {
  return withOutbox(async (db, outbox) => {
    const before = await loadVisible(db, id, user, true);
    if (isClosedStatus(before.status)) throw conflict('Closed tickets cannot be edited');
    const editsDetails = patch.title !== undefined || patch.description !== undefined;
    const editsTriage = patch.priority !== undefined || patch.category !== undefined;
    if (editsDetails && !canEditDetails(before, user)) throw forbidden('You can no longer edit this ticket');
    if (editsTriage && !canTriage(before, user)) throw forbidden('Only the agent working this ticket can change its priority or category');

    const sets: string[] = [];
    const params: unknown[] = [id];
    const set = (column: string, value: unknown) => sets.push(`${column} = $${params.push(value)}`);
    if (patch.title !== undefined && patch.title !== before.title) set('title', patch.title);
    if (patch.description !== undefined && patch.description !== before.description) set('description', patch.description);
    if (patch.category && patch.category !== before.category) {
      set('category', patch.category);
      await recordEvent(db, id, user.id, 'category_changed', before.category, patch.category);
    }
    if (patch.priority && patch.priority !== before.priority) {
      set('priority', patch.priority);
      // The SLA follows the new priority, measured from when the ticket was raised.
      sets.push(`sla_due_at = created_at + make_interval(hours => $${params.push(SLA_HOURS[patch.priority])})`);
      sets.push('sla_warning_sent_at = NULL', 'sla_breach_sent_at = NULL');
      await recordEvent(db, id, user.id, 'priority_changed', before.priority, patch.priority);
    }
    if (editsTriage && sets.length) sets.push(`triaged_by = 'manual'`);
    if (!sets.length) return forViewer(before, user);
    if (editsDetails) await recordEvent(db, id, user.id, 'details_edited');

    await db.query(`UPDATE tickets SET ${sets.join(', ')} WHERE id = $1`, params);
    const after = (await findTicket(db, id))!;
    broadcast(outbox, after, 'updated');
    return forViewer(after, user);
  });
}

export async function addComment(id: string, user: AuthUser, input: { body: string; isInternal: boolean }) {
  const staff = isStaff(user.role);
  if (input.isInternal && !staff) throw forbidden('Only staff can add internal notes');
  return withOutbox(async (db, outbox) => {
    const ticket = await loadVisible(db, id, user, true);
    if (isClosedStatus(ticket.status)) throw conflict('This ticket is closed');

    const comment = (await queryOne(
      `INSERT INTO ticket_comments (ticket_id, author_id, body, is_internal) VALUES ($1, $2, $3, $4)
       RETURNING id, body, is_internal AS "isInternal", created_at AS "createdAt"`,
      [id, user.id, input.body, input.isInternal],
      db,
    ))!;
    // A public reply from staff is the "first response" the SLA reports measure.
    if (staff && !input.isInternal && user.id !== ticket.requesterId && !ticket.firstResponseAt) {
      await db.query(`UPDATE tickets SET first_response_at = now() WHERE id = $1`, [id]);
    }

    const recipients = input.isInternal
      ? [ticket.assigneeId]
      : user.id === ticket.requesterId
        ? [ticket.assigneeId]
        : [ticket.requesterId, ticket.assigneeId];
    const title = input.isInternal ? `Internal note from ${user.name}` : `New reply from ${user.name}`;
    await notify(
      db,
      outbox,
      recipients
        .filter((r): r is string => !!r)
        .map((userId) => ({ userId, type: 'ticket_comment', title, body: label(ticket), ticketId: id })),
      user.id,
    );
    broadcast(outbox, ticket, 'comment', input.isInternal);
    return { ...comment, authorId: user.id, authorName: user.name, authorRole: user.role };
  });
}

export interface StoredFile {
  originalName: string;
  storedName: string;
  mimeType: string;
  size: number;
}

/** Checks that the user may attach files before the upload is accepted. */
export async function assertCanAttach(id: string, user: AuthUser) {
  const ticket = await loadVisible(pool, id, user);
  if (isClosedStatus(ticket.status)) throw conflict('This ticket is closed');
}

export async function addAttachment(id: string, user: AuthUser, file: StoredFile) {
  return withOutbox(async (db, outbox) => {
    const ticket = await loadVisible(db, id, user, true);
    const row = (await queryOne(
      `INSERT INTO ticket_attachments (ticket_id, uploaded_by, original_name, stored_name, mime_type, size_bytes)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id, original_name AS "name", mime_type AS "mimeType", size_bytes AS "size", created_at AS "createdAt"`,
      [id, user.id, file.originalName, file.storedName, file.mimeType, file.size],
      db,
    ))!;
    await recordEvent(db, id, user.id, 'attachment_added', null, file.originalName);
    broadcast(outbox, ticket, 'attachment');
    return { ...row, uploadedBy: user.name };
  });
}

export async function getAttachment(attachmentId: string, user: AuthUser) {
  const file = await queryOne<{ ticketId: string; originalName: string; storedName: string; mimeType: string }>(
    `SELECT ticket_id AS "ticketId", original_name AS "originalName", stored_name AS "storedName", mime_type AS "mimeType"
     FROM ticket_attachments WHERE id = $1`,
    [attachmentId],
  );
  if (!file) throw notFound('Attachment');
  await loadVisible(pool, file.ticketId, user);
  return file;
}
