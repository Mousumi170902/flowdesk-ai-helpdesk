import { CATEGORY_LABEL, PRIORITY_LABEL, STATUS_LABEL } from '../../core/format';
import type { Category, Comment, Priority, TicketEvent, TicketStatus } from '../../core/models';

export type TimelineItem =
  | { kind: 'comment'; at: string; key: string; comment: Comment }
  | { kind: 'event'; at: string; key: string; event: TicketEvent; text: string };

/** Comments and audit events in one chronological stream, like a chat with system lines. */
export function buildTimeline(comments: Comment[], events: TicketEvent[]): TimelineItem[] {
  const items: TimelineItem[] = [
    ...comments.map((comment) => ({ kind: 'comment' as const, at: comment.createdAt, key: `c-${comment.id}`, comment })),
    ...events.map((event) => ({ kind: 'event' as const, at: event.createdAt, key: `e-${event.id}`, event, text: describe(event) })),
  ];
  return items.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

const TRIAGE_SOURCE: Record<string, string> = { 'Triaged by ai': 'triaged by Claude', 'Triaged by rules': 'triaged by keyword rules', 'Triaged by manual': '' };

function describeStatus(from: TicketStatus | null, to: TicketStatus): string {
  switch (to) {
    case 'approved':
      return 'approved this request';
    case 'rejected':
      return 'rejected this request';
    case 'in_progress':
      return from === 'on_hold' ? 'resumed work' : from === 'resolved' ? 'reopened the ticket' : 'started work';
    case 'on_hold':
      return 'put the ticket on hold';
    case 'resolved':
      return 'marked the ticket resolved';
    case 'closed':
      return from === 'resolved' ? 'confirmed the fix and closed the ticket' : 'cancelled the request';
    default:
      return `changed the status to ${STATUS_LABEL[to].toLowerCase()}`;
  }
}

function describe(e: TicketEvent): string {
  switch (e.type) {
    case 'created': {
      const source = TRIAGE_SOURCE[e.note ?? ''];
      return `raised this ticket${source ? ` · ${source}` : ''}`;
    }
    case 'status_changed':
      return describeStatus(e.from as TicketStatus | null, e.to as TicketStatus);
    case 'assigned':
      if (e.to && e.to === e.actorName) return e.from ? `took the ticket over from ${e.from}` : 'picked up the ticket';
      return e.from ? `reassigned the ticket from ${e.from} to ${e.to}` : `assigned the ticket to ${e.to}`;
    case 'unassigned':
      return `unassigned ${e.from ?? 'the ticket'}`;
    case 'priority_changed':
      return `changed the priority from ${PRIORITY_LABEL[e.from as Priority]} to ${PRIORITY_LABEL[e.to as Priority]}`;
    case 'category_changed':
      return `changed the category from ${CATEGORY_LABEL[e.from as Category]} to ${CATEGORY_LABEL[e.to as Category]}`;
    case 'details_edited':
      return 'edited the title or description';
    case 'attachment_added':
      return `attached ${e.to}`;
    case 'sla_breached':
      return 'SLA deadline passed';
    default:
      return e.type.replace(/_/g, ' ');
  }
}
