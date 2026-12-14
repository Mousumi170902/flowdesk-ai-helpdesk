/**
 * Dashboard and export endpoints. Every query reads the v_* reporting views
 * (migration 002), the same layer the CSV export and the AI analyst use.
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne } from '../../db/pool.js';
import { parse } from '../../lib/errors.js';
import { authenticate, authorize } from '../../middleware/auth.js';

const Period = z.object({ days: z.coerce.number().int().min(1).max(365).default(30) });
/** "Last N days" means today plus the N-1 calendar days before it, the same window as the volume chart. */
const PERIOD_START = `(current_date - ($1::int - 1))`;
const ExportQuery = z
  .object({ from: z.iso.date().optional(), to: z.iso.date().optional() })
  .refine((v) => !v.from || !v.to || v.from <= v.to, '"from" must be on or before "to"');

export const reportsRouter = Router();
reportsRouter.use(authenticate, authorize('admin', 'manager', 'agent'));

reportsRouter.get('/summary', async (req, res) => {
  const { days } = parse(Period, req.query);
  const summary = await queryOne(
    `WITH f AS (SELECT *, created_at >= ${PERIOD_START} AS in_period,
                          resolved_at >= ${PERIOD_START} AS resolved_in_period
                FROM v_ticket_facts)
     SELECT
       count(*) FILTER (WHERE is_open)                                 AS "openTickets",
       count(*) FILTER (WHERE is_open AND assignee_id IS NULL)         AS "unassigned",
       count(*) FILTER (WHERE status = 'pending_approval')             AS "pendingApproval",
       count(*) FILTER (WHERE is_open AND sla_breached)                AS "breachedOpen",
       count(*) FILTER (WHERE in_period)                               AS "createdInPeriod",
       count(*) FILTER (WHERE resolved_in_period)                      AS "resolvedInPeriod",
       round(avg(resolution_hours) FILTER (WHERE resolved_in_period), 1)        AS "avgResolutionHours",
       round(avg(first_response_minutes) FILTER (WHERE in_period), 0)           AS "avgFirstResponseMinutes",
       round(100.0 * count(*) FILTER (WHERE resolved_in_period AND NOT sla_breached)
             / nullif(count(*) FILTER (WHERE resolved_in_period), 0), 1)        AS "slaMetPct",
       round(100.0 * count(*) FILTER (WHERE in_period AND triaged_by = 'ai')
             / nullif(count(*) FILTER (WHERE in_period), 0), 1)                 AS "aiTriagedPct"
     FROM f`,
    [days],
  );
  res.json({ days, ...summary });
});

reportsRouter.get('/volume', async (req, res) => {
  const { days } = parse(Period, req.query);
  const items = await query(
    `SELECT to_char(day, 'YYYY-MM-DD') AS day, created, resolved
     FROM v_daily_ticket_volume WHERE day >= ${PERIOD_START} ORDER BY day`,
    [days],
  );
  res.json({ days, items });
});

reportsRouter.get('/breakdown', async (req, res) => {
  const { days } = parse(Period, req.query);
  const by = (column: string) =>
    query<{ key: string; count: number }>(
      `SELECT ${column} AS key, count(*) AS count FROM v_ticket_facts
       WHERE created_at >= ${PERIOD_START} GROUP BY 1 ORDER BY 2 DESC`,
      [days],
    );
  const [byCategory, byPriority, byStatus] = await Promise.all([by('category'), by('priority'), by('status')]);
  res.json({ days, byCategory, byPriority, byStatus });
});

reportsRouter.get('/sla', async (_req, res) => {
  const items = await query(
    `SELECT priority, total, breached, met_pct AS "metPct" FROM v_sla_summary
     ORDER BY array_position(ARRAY['urgent', 'high', 'medium', 'low'], priority)`,
  );
  res.json({ items });
});

reportsRouter.get('/agents', async (_req, res) => {
  const items = await query(
    `SELECT agent_id AS "agentId", agent, open_tickets AS "openTickets", resolved_tickets AS "resolvedTickets",
            avg_resolution_hours AS "avgResolutionHours", sla_met_pct AS "slaMetPct"
     FROM v_agent_performance ORDER BY resolved_tickets DESC, agent`,
  );
  res.json({ items });
});

const EXPORT_COLUMNS = [
  'code', 'title', 'category', 'priority', 'status', 'triaged_by', 'requester', 'assignee',
  'created_at', 'first_response_at', 'resolved_at', 'closed_at', 'sla_due_at', 'sla_breached',
  'first_response_minutes', 'resolution_hours',
] as const;

/** RFC 4180 quoting, plus a leading quote on values a spreadsheet would run as a formula. */
export function csvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  let text = value instanceof Date ? value.toISOString() : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** Flat ticket facts for Power BI / Excel. */
reportsRouter.get('/export.csv', authorize('admin', 'manager'), async (req, res) => {
  const { from, to } = parse(ExportQuery, req.query);
  const rows = await query<Record<string, unknown>>(
    `SELECT ${EXPORT_COLUMNS.join(', ')} FROM v_ticket_facts
     WHERE ($1::date IS NULL OR created_date >= $1::date) AND ($2::date IS NULL OR created_date <= $2::date)
     ORDER BY created_at LIMIT 100000`,
    [from ?? null, to ?? null],
  );
  const lines = [EXPORT_COLUMNS.join(','), ...rows.map((row) => EXPORT_COLUMNS.map((c) => csvCell(row[c])).join(','))];
  res
    .type('text/csv; charset=utf-8')
    .attachment(`flowdesk-tickets-${new Date().toISOString().slice(0, 10)}.csv`)
    .send(`﻿${lines.join('\r\n')}\r\n`);
});
