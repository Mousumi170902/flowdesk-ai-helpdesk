import { describe, expect, it } from 'vitest';
import { csvCell } from '../src/modules/reports/routes.js';
import { rulesTriage } from '../src/modules/tickets/triage.js';
import { allowedActions, nextStatus, requiresApproval, slaDueAt, type TicketRef } from '../src/modules/tickets/workflow.js';
import type { AuthUser, Role } from '../src/types.js';

const user = (role: Role, id = `${role}-1`): AuthUser => ({ id, role, name: role, email: `${role}@x.dev` });
const ticket = (status: TicketRef['status'], assigneeId: string | null = null): TicketRef => ({
  status,
  requesterId: 'customer-1',
  assigneeId,
});

describe('workflow rules', () => {
  it('lets only managers decide on approvals', () => {
    expect(allowedActions(ticket('pending_approval'), user('manager'))).toEqual(['approve', 'reject', 'cancel']);
    expect(allowedActions(ticket('pending_approval'), user('agent'))).toEqual([]);
    expect(allowedActions(ticket('pending_approval'), user('customer'))).toEqual(['cancel']);
  });

  it('lets any agent pick up an unassigned ticket, but only the assignee work an assigned one', () => {
    expect(allowedActions(ticket('new'), user('agent'))).toEqual(['start']);
    expect(allowedActions(ticket('in_progress', 'agent-1'), user('agent'))).toEqual(['hold', 'resolve']);
    expect(allowedActions(ticket('in_progress', 'agent-2'), user('agent'))).toEqual([]);
  });

  it('lets the requester confirm or reopen a resolved ticket', () => {
    expect(allowedActions(ticket('resolved', 'agent-1'), user('customer'))).toEqual(['reopen', 'close']);
  });

  it('allows nothing on closed or rejected tickets', () => {
    for (const role of ['admin', 'manager', 'agent', 'customer'] as const) {
      expect(allowedActions(ticket('closed'), user(role))).toEqual([]);
      expect(allowedActions(ticket('rejected'), user(role))).toEqual([]);
    }
  });

  it('reports forbidden, conflicting and incomplete actions distinctly', () => {
    expect(() => nextStatus(ticket('pending_approval'), user('agent'), 'approve')).toThrow(expect.objectContaining({ status: 403 }));
    expect(() => nextStatus(ticket('resolved'), user('manager'), 'approve')).toThrow(expect.objectContaining({ status: 409 }));
    expect(() => nextStatus(ticket('pending_approval'), user('manager'), 'reject', '  ')).toThrow(expect.objectContaining({ status: 400 }));
    expect(nextStatus(ticket('pending_approval'), user('manager'), 'reject', 'Out of policy')).toBe('rejected');
  });

  it('needs approval for access and billing requests only', () => {
    expect(requiresApproval('access')).toBe(true);
    expect(requiresApproval('billing')).toBe(true);
    expect(requiresApproval('hardware')).toBe(false);
  });

  it('sets the SLA deadline from the priority', () => {
    const created = new Date('2026-01-01T00:00:00Z');
    expect(slaDueAt(created, 'urgent').toISOString()).toBe('2026-01-01T04:00:00.000Z');
    expect(slaDueAt(created, 'low').toISOString()).toBe('2026-01-04T00:00:00.000Z');
  });
});

describe('rules triage', () => {
  it.each([
    ['VPN keeps dropping', 'The VPN disconnects every few minutes from home.', 'network'],
    ['Need access to finance drive', 'Please grant me permission to the finance shared drive.', 'access'],
    ['Refund for duplicate charge', 'We were charged twice on the last invoice.', 'billing'],
    ['Printer jammed', 'The printer on floor 3 jams on every job.', 'hardware'],
    ['Excel crashes', 'Excel crashes when I open big files.', 'software'],
    ['Office party', 'Can we book the terrace for Friday evening?', 'other'],
  ])('classifies "%s" as %s', (title, description, category) => {
    expect(rulesTriage({ title, description }).category).toBe(category);
  });

  it('spots urgency and low-priority wording', () => {
    expect(rulesTriage({ title: 'Network outage', description: 'Entire floor is offline, all users affected.' }).priority).toBe('urgent');
    expect(rulesTriage({ title: 'Cannot open Outlook', description: 'Outlook is not working since morning.' }).priority).toBe('high');
    expect(rulesTriage({ title: 'Question about retention', description: 'How do I restore old emails?' }).priority).toBe('low');
  });
});

describe('csv export cells', () => {
  it('quotes separators and neutralises spreadsheet formulas', () => {
    expect(csvCell('plain')).toBe('plain');
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('=HYPERLINK("http://evil")')).toBe(`"'=HYPERLINK(""http://evil"")"`);
    expect(csvCell(null)).toBe('');
  });
});
