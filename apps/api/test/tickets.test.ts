import { beforeEach, describe, expect, it } from 'vitest';
import { pool } from '../src/db/pool.js';
import { act, api, bearer, notificationsOf, raiseTicket, resetDb, team } from './helpers.js';

describe('tickets', () => {
  let t: Awaited<ReturnType<typeof team>>;
  beforeEach(async () => {
    await resetDb();
    t = await team();
  });

  it('triages a new ticket with the rules fallback when no AI service is configured', async () => {
    const ticket = await raiseTicket(t.customer, {
      title: 'VPN disconnects all the time',
      description: 'The VPN drops every five minutes when working from home.',
    });
    expect(ticket).toMatchObject({ code: 'FD-1001', status: 'new', category: 'network' });
    const { rows } = await pool.query('SELECT triaged_by, ai_summary FROM tickets WHERE id = $1', [ticket.id]);
    expect(rows[0]).toMatchObject({ triaged_by: 'rules' });
    expect(rows[0].ai_summary).toContain('VPN');
  });

  it('previews triage before the ticket is submitted', async () => {
    const res = await api()
      .post('/api/tickets/triage-preview')
      .set(bearer(t.customer))
      .send({ title: 'Need access to HR portal', description: 'Please grant me permission to the HR portal.' });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ category: 'access', source: 'rules', requiresApproval: true });
  });

  it('runs an access request through approval, work and confirmation', async () => {
    const ticket = await raiseTicket(t.customer, {
      title: 'Access to finance drive',
      description: 'I need access to the finance shared drive for month-end.',
      category: 'access',
      priority: 'medium',
    });
    expect(ticket.status).toBe('pending_approval');
    expect((await notificationsOf(t.manager.id)).map((n) => n.type)).toContain('approval_requested');

    // Agents cannot start it before a manager approves.
    expect((await act(t.agent, ticket.id, 'start')).status).toBe(409);
    expect((await act(t.agent, ticket.id, 'approve')).status).toBe(403);

    const approved = await act(t.manager, ticket.id, 'approve', 'OK for month-end');
    expect(approved.body.ticket).toMatchObject({ status: 'approved', approvedByName: t.manager.name, decisionNote: 'OK for month-end' });

    const started = await act(t.agent, ticket.id, 'start');
    expect(started.body.ticket).toMatchObject({ status: 'in_progress', assigneeId: t.agent.id });
    expect(started.body.ticket.firstResponseAt).toBeTruthy();

    // Only the assignee (or a manager) works it from here.
    expect((await act(t.otherAgent, ticket.id, 'resolve')).status).toBe(403);
    expect((await act(t.agent, ticket.id, 'resolve')).body.ticket.status).toBe('resolved');
    expect((await notificationsOf(t.customer.id)).map((n) => n.type)).toEqual(['ticket_approve', 'ticket_start', 'ticket_resolve']);

    const closed = await act(t.customer, ticket.id, 'close');
    expect(closed.body.ticket).toMatchObject({ status: 'closed' });
    expect(closed.body.ticket.closedAt).toBeTruthy();

    const detail = await api().get(`/api/tickets/${ticket.id}`).set(bearer(t.customer));
    expect(detail.body.events.map((e: { type: string; to: string | null }) => `${e.type}:${e.to}`)).toEqual([
      'created:pending_approval',
      'status_changed:approved',
      'status_changed:in_progress',
      `assigned:${t.agent.name}`,
      'status_changed:resolved',
      'status_changed:closed',
    ]);
    expect(detail.body.allowedActions).toEqual([]);
  });

  it('requires a reason to reject, hold or reopen', async () => {
    const ticket = await raiseTicket(t.customer, { category: 'billing', priority: 'low' });
    const res = await act(t.manager, ticket.id, 'reject');
    expect(res.status).toBe(400);
    expect((await act(t.manager, ticket.id, 'reject', 'Not in budget')).body.ticket.status).toBe('rejected');
  });

  it('hides other people’s tickets from requesters', async () => {
    const mine = await raiseTicket(t.customer);
    await raiseTicket(t.otherCustomer);

    const res = await api().get(`/api/tickets/${mine.id}`).set(bearer(t.otherCustomer));
    expect(res.status).toBe(404);
    const list = await api().get('/api/tickets').set(bearer(t.otherCustomer));
    expect(list.body.total).toBe(1);
    const staffList = await api().get('/api/tickets').set(bearer(t.agent));
    expect(staffList.body.total).toBe(2);
  });

  it('keeps internal notes and the AI draft reply away from requesters', async () => {
    const ticket = await raiseTicket(t.customer);
    const note = await api()
      .post(`/api/tickets/${ticket.id}/comments`)
      .set(bearer(t.agent))
      .send({ body: 'Probably the driver update', isInternal: true });
    expect(note.status).toBe(201);
    await api().post(`/api/tickets/${ticket.id}/comments`).set(bearer(t.agent)).send({ body: 'Looking into it' });

    const forCustomer = await api().get(`/api/tickets/${ticket.id}`).set(bearer(t.customer));
    expect(forCustomer.body.comments.map((c: { body: string }) => c.body)).toEqual(['Looking into it']);
    expect(forCustomer.body.ticket.aiSuggestedReply).toBeNull();
    expect(forCustomer.body.permissions.internalNote).toBe(false);

    const forAgent = await api().get(`/api/tickets/${ticket.id}`).set(bearer(t.agent));
    expect(forAgent.body.comments).toHaveLength(2);
    expect(forAgent.body.ticket.aiSuggestedReply).toBeTruthy();

    const sneaky = await api()
      .post(`/api/tickets/${ticket.id}/comments`)
      .set(bearer(t.customer))
      .send({ body: 'hidden?', isInternal: true });
    expect(sneaky.status).toBe(403);
  });

  it('counts the first public staff reply as the first response', async () => {
    const ticket = await raiseTicket(t.customer);
    await api().post(`/api/tickets/${ticket.id}/comments`).set(bearer(t.agent)).send({ body: 'Internal only', isInternal: true });
    let detail = await api().get(`/api/tickets/${ticket.id}`).set(bearer(t.agent));
    expect(detail.body.ticket.firstResponseAt).toBeNull();

    await api().post(`/api/tickets/${ticket.id}/comments`).set(bearer(t.agent)).send({ body: 'On it' });
    detail = await api().get(`/api/tickets/${ticket.id}`).set(bearer(t.agent));
    expect(detail.body.ticket.firstResponseAt).toBeTruthy();
    expect((await notificationsOf(t.customer.id)).map((n) => n.type)).toEqual(['ticket_comment']);
  });

  it('lets only managers assign, and only to active staff', async () => {
    const ticket = await raiseTicket(t.customer);
    expect((await api().post(`/api/tickets/${ticket.id}/assign`).set(bearer(t.agent)).send({ assigneeId: t.agent.id })).status).toBe(403);
    expect(
      (await api().post(`/api/tickets/${ticket.id}/assign`).set(bearer(t.manager)).send({ assigneeId: t.customer.id })).status,
    ).toBe(400);

    const res = await api().post(`/api/tickets/${ticket.id}/assign`).set(bearer(t.manager)).send({ assigneeId: t.otherAgent.id });
    expect(res.body.ticket.assigneeName).toBe(t.otherAgent.name);
    expect((await notificationsOf(t.otherAgent.id)).map((n) => n.type)).toEqual(['ticket_assigned']);
    // Now assigned to someone else, so this agent cannot start it.
    expect((await act(t.agent, ticket.id, 'start')).status).toBe(403);
  });

  it('moves the SLA deadline when the priority changes', async () => {
    const ticket = await raiseTicket(t.customer, { priority: 'low', category: 'hardware' });
    const res = await api().patch(`/api/tickets/${ticket.id}`).set(bearer(t.agent)).send({ priority: 'urgent' });
    expect(res.status).toBe(200);
    const hours = (Date.parse(res.body.ticket.slaDueAt) - Date.parse(res.body.ticket.createdAt)) / 3_600_000;
    expect(hours).toBeCloseTo(4);
    expect(res.body.ticket.triagedBy).toBe('manual');

    const customerEdit = await api().patch(`/api/tickets/${ticket.id}`).set(bearer(t.customer)).send({ priority: 'low' });
    expect(customerEdit.status).toBe(403);
  });

  it('lets the requester edit details only until work starts', async () => {
    const ticket = await raiseTicket(t.customer);
    const edit = await api().patch(`/api/tickets/${ticket.id}`).set(bearer(t.customer)).send({ title: 'Laptop screen flickers on battery' });
    expect(edit.body.ticket.title).toBe('Laptop screen flickers on battery');
    await act(t.agent, ticket.id, 'start');
    expect((await api().patch(`/api/tickets/${ticket.id}`).set(bearer(t.customer)).send({ title: 'Changed again' })).status).toBe(403);
  });

  it('filters, searches and paginates the list', async () => {
    await raiseTicket(t.customer, { title: 'Printer jams constantly', description: 'The third floor printer jams on every job.', priority: 'high', category: 'hardware' });
    await raiseTicket(t.customer, { title: 'Outlook calendar not syncing', description: 'Invites do not appear in Outlook.', priority: 'low', category: 'software' });
    const third = await raiseTicket(t.customer, { title: 'VPN disconnects', description: 'VPN drops every few minutes.', priority: 'urgent', category: 'network' });
    await act(t.agent, third.id, 'start');

    const search = await api().get('/api/tickets?q=printer').set(bearer(t.agent));
    expect(search.body.items.map((x: { title: string }) => x.title)).toEqual(['Printer jams constantly']);

    const byCode = await api().get('/api/tickets?q=FD-1002').set(bearer(t.agent));
    expect(byCode.body.items[0].title).toBe('Outlook calendar not syncing');

    const mine = await api().get('/api/tickets?assignee=me').set(bearer(t.agent));
    expect(mine.body.total).toBe(1);

    const filtered = await api().get('/api/tickets?status=new&priority=high,low').set(bearer(t.agent));
    expect(filtered.body.total).toBe(2);

    const sorted = await api().get('/api/tickets?sort=priority&pageSize=1&page=1').set(bearer(t.agent));
    expect(sorted.body).toMatchObject({ total: 3, page: 1, pageSize: 1 });
    expect(sorted.body.items[0].priority).toBe('urgent');

    expect((await api().get('/api/tickets?status=bogus').set(bearer(t.agent))).status).toBe(400);
  });

  it('reports counts per status for the dashboard cards', async () => {
    const a = await raiseTicket(t.customer);
    await raiseTicket(t.customer, { category: 'access', priority: 'medium' });
    await act(t.agent, a.id, 'start');
    const res = await api().get('/api/tickets/stats').set(bearer(t.agent));
    expect(res.body).toMatchObject({ total: 2, open: 2, assignedToMeOpen: 1, byStatus: { in_progress: 1, pending_approval: 1 } });
  });

  it('rejects malformed ids and bodies with a clear error', async () => {
    const bad = await api().get('/api/tickets/not-a-uuid').set(bearer(t.agent));
    expect(bad.status).toBe(400);
    const res = await api().post('/api/tickets').set(bearer(t.customer)).send({ title: 'Hi', description: 'short' });
    expect(res.status).toBe(400);
    expect(res.body.error.details.map((d: { path: string }) => d.path)).toEqual(['title', 'description']);
  });
});
