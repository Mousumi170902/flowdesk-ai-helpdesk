import { Injectable, signal } from '@angular/core';
import type { Category, Priority, Role, Ticket, TicketAction, TicketStatus } from './models';

export const STATUS_LABEL: Record<TicketStatus, string> = {
  new: 'New',
  pending_approval: 'Pending approval',
  approved: 'Approved',
  rejected: 'Rejected',
  in_progress: 'In progress',
  on_hold: 'On hold',
  resolved: 'Resolved',
  closed: 'Closed',
};

/** Badge colours: a soft fill with dark text, so the label is readable without relying on colour. */
export const STATUS_STYLE: Record<TicketStatus, string> = {
  new: 'bg-sky-50 text-sky-800 ring-sky-200',
  pending_approval: 'bg-amber-50 text-amber-800 ring-amber-200',
  approved: 'bg-teal-50 text-teal-800 ring-teal-200',
  rejected: 'bg-rose-50 text-rose-800 ring-rose-200',
  in_progress: 'bg-indigo-50 text-indigo-800 ring-indigo-200',
  on_hold: 'bg-slate-100 text-slate-700 ring-slate-300',
  resolved: 'bg-emerald-50 text-emerald-800 ring-emerald-200',
  closed: 'bg-slate-50 text-slate-500 ring-slate-200',
};

export const PRIORITY_LABEL: Record<Priority, string> = { urgent: 'Urgent', high: 'High', medium: 'Medium', low: 'Low' };
export const PRIORITY_STYLE: Record<Priority, string> = {
  urgent: 'text-rose-700',
  high: 'text-orange-700',
  medium: 'text-slate-700',
  low: 'text-slate-500',
};
export const PRIORITY_DOT: Record<Priority, string> = {
  urgent: 'bg-rose-600',
  high: 'bg-orange-500',
  medium: 'bg-sky-500',
  low: 'bg-slate-400',
};

export const CATEGORY_LABEL: Record<Category, string> = {
  hardware: 'Hardware',
  software: 'Software',
  network: 'Network',
  access: 'Access',
  billing: 'Billing',
  other: 'Other',
};

export const ROLE_LABEL: Record<Role, string> = { admin: 'Admin', manager: 'Manager', agent: 'Agent', customer: 'Requester' };

export const ACTION_LABEL: Record<TicketAction, string> = {
  approve: 'Approve',
  reject: 'Reject',
  start: 'Start work',
  hold: 'Put on hold',
  resume: 'Resume',
  resolve: 'Mark resolved',
  reopen: 'Reopen',
  close: 'Confirm & close',
  cancel: 'Cancel request',
};

/** Actions the API refuses without a note: ask for one before sending. */
export const NOTE_REQUIRED: readonly TicketAction[] = ['reject', 'hold', 'reopen'];

export const ACTION_STYLE: Record<TicketAction, 'primary' | 'secondary' | 'danger'> = {
  approve: 'primary',
  reject: 'danger',
  start: 'primary',
  hold: 'secondary',
  resume: 'primary',
  resolve: 'primary',
  reopen: 'secondary',
  close: 'primary',
  cancel: 'danger',
};

export function timeAgo(iso: string, now = Date.now()): string {
  const seconds = Math.round((now - Date.parse(iso)) / 1000);
  if (seconds < 45) return 'just now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

export function formatDateTime(iso: string | null): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

/** "3h 20m" style duration from milliseconds. */
export function duration(ms: number): string {
  const minutes = Math.max(0, Math.round(ms / 60_000));
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours}h ${minutes % 60}m`;
  return `${Math.floor(hours / 24)}d ${hours % 24}h`;
}

export type SlaState = { label: string; tone: 'ok' | 'warn' | 'breached' | 'met' | 'none' };

const DONE: readonly TicketStatus[] = ['resolved', 'closed', 'rejected'];

/** What the SLA column shows: time left, overdue time, or the final outcome. */
export function slaState(ticket: Pick<Ticket, 'status' | 'slaDueAt' | 'createdAt' | 'resolvedAt' | 'slaBreached'>, now: number): SlaState {
  if (DONE.includes(ticket.status)) {
    if (!ticket.resolvedAt) return { label: '—', tone: 'none' };
    return ticket.slaBreached ? { label: 'Resolved late', tone: 'breached' } : { label: 'Resolved on time', tone: 'met' };
  }
  const due = Date.parse(ticket.slaDueAt);
  if (now >= due) return { label: `Overdue ${duration(now - due)}`, tone: 'breached' };
  const total = due - Date.parse(ticket.createdAt);
  const left = due - now;
  return { label: `${duration(left)} left`, tone: left / total <= 0.25 ? 'warn' : 'ok' };
}

export const SLA_STYLE: Record<SlaState['tone'], string> = {
  ok: 'text-slate-600',
  warn: 'text-amber-700 font-medium',
  breached: 'text-rose-700 font-medium',
  met: 'text-emerald-700',
  none: 'text-slate-400',
};

export function initials(name: string): string {
  return name
    .split(/\s+/)
    .map((part) => part[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();
}

/** A shared ticking clock, so SLA countdowns update without each row running a timer. */
@Injectable({ providedIn: 'root' })
export class Clock {
  readonly now = signal(Date.now());
  constructor() {
    setInterval(() => this.now.set(Date.now()), 30_000);
  }
}
