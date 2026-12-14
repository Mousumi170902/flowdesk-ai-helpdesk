/**
 * The ticket workflow as data: which actions exist, which states each one moves
 * between, and who may perform it. The API, the UI's buttons
 * (`allowedActions`) and the tests all read these rules, so they cannot drift.
 *
 *   new              ─ start   ─► in_progress
 *   pending_approval ─ approve ─► approved ─ start ─► in_progress
 *   pending_approval ─ reject  ─► rejected
 *   in_progress      ─ hold    ─► on_hold ─ resume ─► in_progress
 *   in_progress      ─ resolve ─► resolved
 *   resolved         ─ close   ─► closed   (or reopen ─► in_progress)
 *   new / pending_approval / approved ─ cancel ─► closed
 */
import { badRequest, conflict, forbidden } from '../../lib/errors.js';
import { isStaff, type AuthUser, type Category, type Priority, type TicketStatus } from '../../types.js';

/** Response + resolution target per priority, in hours. */
export const SLA_HOURS: Record<Priority, number> = { urgent: 4, high: 8, medium: 24, low: 72 };

export const slaDueAt = (createdAt: Date, priority: Priority) =>
  new Date(createdAt.getTime() + SLA_HOURS[priority] * 3_600_000);

/** Access grants and billing changes need a manager's sign-off before work starts. */
export const APPROVAL_CATEGORIES: readonly Category[] = ['access', 'billing'];
export const requiresApproval = (category: Category) => APPROVAL_CATEGORIES.includes(category);

export const ACTIONS = ['approve', 'reject', 'start', 'hold', 'resume', 'resolve', 'reopen', 'close', 'cancel'] as const;
export type TicketAction = (typeof ACTIONS)[number];

/**
 * - `manager`: a manager or admin.
 * - `worker`: whoever may work the ticket: its assigned agent, any agent while
 *   it is unassigned, or a manager/admin.
 * - `requester`: the person who raised the ticket.
 */
type Actor = 'manager' | 'worker' | 'requester';

interface Rule {
  from: readonly TicketStatus[];
  to: TicketStatus;
  who: readonly Actor[];
  noteRequired?: boolean;
}

export const RULES: Record<TicketAction, Rule> = {
  approve: { from: ['pending_approval'], to: 'approved', who: ['manager'] },
  reject: { from: ['pending_approval'], to: 'rejected', who: ['manager'], noteRequired: true },
  start: { from: ['new', 'approved'], to: 'in_progress', who: ['worker'] },
  hold: { from: ['in_progress'], to: 'on_hold', who: ['worker'], noteRequired: true },
  resume: { from: ['on_hold'], to: 'in_progress', who: ['worker'] },
  resolve: { from: ['in_progress'], to: 'resolved', who: ['worker'] },
  reopen: { from: ['resolved'], to: 'in_progress', who: ['requester', 'manager'], noteRequired: true },
  close: { from: ['resolved'], to: 'closed', who: ['requester', 'manager'] },
  cancel: { from: ['new', 'pending_approval', 'approved'], to: 'closed', who: ['requester', 'manager'] },
};

export interface TicketRef {
  status: TicketStatus;
  requesterId: string;
  assigneeId: string | null;
}

function actorsFor(ticket: TicketRef, user: AuthUser): Set<Actor> {
  const actors = new Set<Actor>();
  if (user.role === 'admin' || user.role === 'manager') actors.add('manager').add('worker');
  if (user.role === 'agent' && (ticket.assigneeId === null || ticket.assigneeId === user.id)) actors.add('worker');
  if (ticket.requesterId === user.id) actors.add('requester');
  return actors;
}

const permits = (rule: Rule, actors: Set<Actor>) => rule.who.some((a) => actors.has(a));

/** The actions `user` can take on `ticket` right now: drives the UI's buttons. */
export function allowedActions(ticket: TicketRef, user: AuthUser): TicketAction[] {
  const actors = actorsFor(ticket, user);
  return ACTIONS.filter((action) => RULES[action].from.includes(ticket.status) && permits(RULES[action], actors));
}

/** Validates an action and returns the status it leads to. */
export function nextStatus(ticket: TicketRef, user: AuthUser, action: TicketAction, note?: string): TicketStatus {
  const rule = RULES[action];
  if (!permits(rule, actorsFor(ticket, user))) throw forbidden(`You cannot ${action} this ticket`);
  if (!rule.from.includes(ticket.status)) {
    throw conflict(`Cannot ${action} a ticket that is ${ticket.status.replace('_', ' ')}`);
  }
  if (rule.noteRequired && !note?.trim()) throw badRequest(`A note is required to ${action} a ticket`);
  return rule.to;
}

/** Staff see every ticket; everyone else sees only the tickets they raised. */
export const canView = (ticket: TicketRef, user: AuthUser) => isStaff(user.role) || ticket.requesterId === user.id;

/** Title and description stay editable by the requester until work starts. */
export const canEditDetails = (ticket: TicketRef, user: AuthUser) =>
  user.role === 'admin' ||
  user.role === 'manager' ||
  (ticket.requesterId === user.id && (ticket.status === 'new' || ticket.status === 'pending_approval'));

/** Priority and category are triage decisions, made by whoever works the ticket. */
export const canTriage = (ticket: TicketRef, user: AuthUser) => actorsFor(ticket, user).has('worker');

export const canAssign = (user: AuthUser) => user.role === 'admin' || user.role === 'manager';

export const isClosedStatus = (status: TicketStatus) => status === 'closed' || status === 'rejected';
