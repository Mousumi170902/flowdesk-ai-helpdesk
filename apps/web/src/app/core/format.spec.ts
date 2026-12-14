import { slaState } from './format';
import type { Ticket } from './models';

const HOUR = 3_600_000;
const created = Date.parse('2026-12-14T08:00:00Z');
const ticket = (over: Partial<Ticket> = {}) =>
  ({
    status: 'in_progress',
    createdAt: new Date(created).toISOString(),
    slaDueAt: new Date(created + 8 * HOUR).toISOString(),
    resolvedAt: null,
    slaBreached: false,
    ...over,
  }) as Ticket;

describe('slaState', () => {
  it.each([
    ['plenty of time left', ticket(), created + HOUR, { label: '7h 0m left', tone: 'ok' }],
    ['in the last quarter of the SLA', ticket(), created + 7 * HOUR, { label: '1h 0m left', tone: 'warn' }],
    ['past the deadline', ticket(), created + 10 * HOUR, { label: 'Overdue 2h 0m', tone: 'breached' }],
    ['resolved in time', ticket({ status: 'resolved', resolvedAt: new Date(created).toISOString() }), created + 99 * HOUR, { label: 'Resolved on time', tone: 'met' }],
    ['closed after the deadline', ticket({ status: 'closed', resolvedAt: new Date(created).toISOString(), slaBreached: true }), created, { label: 'Resolved late', tone: 'breached' }],
  ])('%s', (_case, t, now, expected) => {
    expect(slaState(t, now)).toEqual(expected);
  });
});
