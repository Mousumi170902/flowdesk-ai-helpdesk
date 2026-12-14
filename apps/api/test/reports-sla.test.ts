import { beforeEach, describe, expect, it } from 'vitest';
import { pool } from '../src/db/pool.js';
import { runSlaCheck } from '../src/jobs/sla-monitor.js';
import { act, api, bearer, notificationsOf, raiseTicket, resetDb, team } from './helpers.js';

describe('reports', () => {
  let t: Awaited<ReturnType<typeof team>>;
  beforeEach(async () => {
    await resetDb();
    t = await team();
  });

  it('summarises open, breached and resolved tickets', async () => {
    const a = await raiseTicket(t.customer, { priority: 'high', category: 'hardware' });
    const b = await raiseTicket(t.customer, { priority: 'low', category: 'software' });
    await raiseTicket(t.customer, { category: 'access', priority: 'medium' });
    await act(t.agent, a.id, 'start');
    await act(t.agent, a.id, 'resolve');
    await pool.query(`UPDATE tickets SET sla_due_at = now() - interval '1 hour' WHERE id = $1`, [b.id]);

    const res = await api().get('/api/reports/summary?days=7').set(bearer(t.manager));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      days: 7,
      openTickets: 2,
      unassigned: 2,
      pendingApproval: 1,
      breachedOpen: 1,
      createdInPeriod: 3,
      resolvedInPeriod: 1,
      slaMetPct: 100,
    });

    const volume = await api().get('/api/reports/volume?days=7').set(bearer(t.manager));
    expect(volume.body.items.at(-1)).toMatchObject({ created: 3, resolved: 1 });

    const agents = await api().get('/api/reports/agents').set(bearer(t.manager));
    expect(agents.body.items.find((x: { agentId: string }) => x.agentId === t.agent.id)).toMatchObject({ resolvedTickets: 1 });
  });

  it('counts "last N days" by calendar day in both the summary and the volume chart', async () => {
    const first = await raiseTicket(t.customer);
    const before = await raiseTicket(t.customer);
    // Start of the oldest day in a 7-day window, and late on the day just before it.
    await pool.query(`UPDATE tickets SET created_at = current_date - 6 WHERE id = $1`, [first.id]);
    await pool.query(`UPDATE tickets SET created_at = current_date - 7 + interval '23 hours' WHERE id = $1`, [before.id]);

    const summary = await api().get('/api/reports/summary?days=7').set(bearer(t.manager));
    const volume = await api().get('/api/reports/volume?days=7').set(bearer(t.manager));
    const charted = volume.body.items.reduce((n: number, d: { created: number }) => n + Number(d.created), 0);
    expect(volume.body.items).toHaveLength(7);
    expect(summary.body.createdInPeriod).toBe(1);
    expect(charted).toBe(1);
  });

  it('is closed to requesters, and the export to agents', async () => {
    expect((await api().get('/api/reports/summary').set(bearer(t.customer))).status).toBe(403);
    expect((await api().get('/api/reports/export.csv').set(bearer(t.agent))).status).toBe(403);
  });

  it('exports CSV that is safe to open in a spreadsheet', async () => {
    await raiseTicket(t.customer, { title: '=cmd|calc formula title', description: 'A title that looks like a formula.' });
    const res = await api().get('/api/reports/export.csv').set(bearer(t.manager));
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/csv');
    expect(res.headers['content-disposition']).toMatch(/attachment; filename="?flowdesk-tickets-\d{4}-\d{2}-\d{2}\.csv/);
    const [header, row] = res.text.replace(/^﻿/, '').trim().split('\r\n');
    expect(header).toBe(
      'code,title,category,priority,status,triaged_by,requester,assignee,created_at,first_response_at,resolved_at,closed_at,sla_due_at,sla_breached,first_response_minutes,resolution_hours',
    );
    expect(row).toContain("FD-1001,'=cmd|calc formula title,");
  });
});

describe('SLA monitor', () => {
  beforeEach(resetDb);

  it('warns at 75% of the SLA and alerts on breach, once each', async () => {
    const t = await team();
    const warn = await raiseTicket(t.customer, { priority: 'high', category: 'hardware' });
    const breach = await raiseTicket(t.customer, { priority: 'high', category: 'software' });
    await act(t.agent, breach.id, 'start');
    // 8h SLA: move "created" back 7h (87%) for one ticket and 9h (past due) for the other.
    await pool.query(`UPDATE tickets SET created_at = created_at - interval '7 hours', sla_due_at = sla_due_at - interval '7 hours' WHERE id = $1`, [warn.id]);
    await pool.query(`UPDATE tickets SET created_at = created_at - interval '9 hours', sla_due_at = sla_due_at - interval '9 hours' WHERE id = $1`, [breach.id]);

    expect(await runSlaCheck()).toEqual({ warned: 1, breached: 1 });
    expect(await runSlaCheck()).toEqual({ warned: 0, breached: 0 });

    // Unassigned ticket: managers and admins get the warning.
    expect((await notificationsOf(t.manager.id)).map((n) => n.type).sort()).toEqual(['sla_breached', 'sla_warning']);
    expect((await notificationsOf(t.agent.id)).map((n) => n.type)).toEqual(['sla_breached']);

    const detail = await api().get(`/api/tickets/${breach.id}`).set(bearer(t.agent));
    expect(detail.body.ticket.slaBreached).toBe(true);
    expect(detail.body.events.at(-1).type).toBe('sla_breached');
  });
});
