import type { Comment, TicketEvent } from '../../core/models';
import { buildTimeline } from './timeline';

const event = (id: number, at: string, over: Partial<TicketEvent>): TicketEvent => ({
  id,
  type: 'assigned',
  from: null,
  to: null,
  note: null,
  createdAt: `2026-12-14T${at}:00Z`,
  actorName: 'Priya Sharma',
  ...over,
});

describe('buildTimeline', () => {
  it('merges comments and events in time order and words self-assignment naturally', () => {
    const comment: Comment = { id: 'c7', body: 'On it.', isInternal: false, createdAt: '2026-12-14T09:30:00Z', authorId: 'u2', authorName: 'Neha Iyer', authorRole: 'agent' };
    const items = buildTimeline(
      [comment],
      [
        event(2, '10:00', { to: 'Neha Iyer' }),
        event(1, '09:00', { to: 'Neha Iyer', actorName: 'Neha Iyer' }),
        event(3, '11:00', { from: 'Neha Iyer', to: 'Rohan Verma', actorName: 'Rohan Verma' }),
      ],
    );

    expect(items.map((i) => i.key)).toEqual(['e-1', 'c-c7', 'e-2', 'e-3']);
    expect(items.flatMap((i) => (i.kind === 'event' ? [i.text] : []))).toEqual([
      'picked up the ticket',
      'assigned the ticket to Neha Iyer',
      'took the ticket over from Neha Iyer',
    ]);
  });
});
