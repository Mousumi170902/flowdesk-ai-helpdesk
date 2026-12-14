-- Reporting layer. The dashboard, the CSV export (Power BI / Excel) and the AI
-- analytics agent all read these views, never the base tables, so they share
-- one definition of "breached", "open" and "resolution time".

CREATE VIEW v_ticket_facts AS
SELECT
  t.id,
  t.code,
  t.title,
  t.category::text                                   AS category,
  t.priority::text                                   AS priority,
  t.status::text                                     AS status,
  t.triaged_by::text                                 AS triaged_by,
  r.name                                             AS requester,
  t.assignee_id,
  a.name                                             AS assignee,
  t.created_at,
  t.created_at::date                                 AS created_date,
  t.first_response_at,
  t.resolved_at,
  t.closed_at,
  t.sla_due_at,
  t.status IN ('new', 'pending_approval', 'approved', 'in_progress', 'on_hold') AS is_open,
  CASE
    WHEN t.resolved_at IS NOT NULL THEN t.resolved_at > t.sla_due_at
    WHEN t.status IN ('rejected', 'closed') THEN false
    ELSE now() > t.sla_due_at
  END                                                AS sla_breached,
  round(extract(epoch FROM (t.first_response_at - t.created_at)) / 60.0, 1) AS first_response_minutes,
  round(extract(epoch FROM (t.resolved_at - t.created_at)) / 3600.0, 2)     AS resolution_hours
FROM tickets t
JOIN users r ON r.id = t.requester_id
LEFT JOIN users a ON a.id = t.assignee_id;

CREATE VIEW v_daily_ticket_volume AS
WITH days AS (
  SELECT generate_series(
           (SELECT coalesce(min(created_at)::date, current_date) FROM tickets),
           current_date,
           interval '1 day'
         )::date AS day
)
SELECT
  d.day,
  (SELECT count(*) FROM tickets t WHERE t.created_at::date = d.day)  AS created,
  (SELECT count(*) FROM tickets t WHERE t.resolved_at::date = d.day) AS resolved
FROM days d;

CREATE VIEW v_agent_performance AS
SELECT
  u.id                                                        AS agent_id,
  u.name                                                      AS agent,
  count(f.id) FILTER (WHERE f.is_open)                        AS open_tickets,
  count(f.id) FILTER (WHERE f.resolved_at IS NOT NULL)        AS resolved_tickets,
  round(avg(f.resolution_hours) FILTER (WHERE f.resolved_at IS NOT NULL), 2) AS avg_resolution_hours,
  round(
    100.0 * count(f.id) FILTER (WHERE f.resolved_at IS NOT NULL AND NOT f.sla_breached)
    / nullif(count(f.id) FILTER (WHERE f.resolved_at IS NOT NULL), 0),
    1
  )                                                           AS sla_met_pct
FROM users u
LEFT JOIN v_ticket_facts f ON f.assignee_id = u.id
WHERE u.role = 'agent' AND u.is_active
GROUP BY u.id, u.name;

CREATE VIEW v_sla_summary AS
SELECT
  priority,
  count(*)                                       AS total,
  count(*) FILTER (WHERE sla_breached)           AS breached,
  round(100.0 * count(*) FILTER (WHERE NOT sla_breached) / nullif(count(*), 0), 1) AS met_pct
FROM v_ticket_facts
WHERE status NOT IN ('rejected')
GROUP BY priority;
