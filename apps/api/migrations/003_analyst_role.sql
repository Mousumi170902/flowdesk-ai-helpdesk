-- Least-privilege role for the AI analytics agent. It can read the reporting
-- views and nothing else: no base tables, so no emails or password hashes.
-- The migration runner gives it a login password when ANALYST_DB_PASSWORD is set.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'flowdesk_analyst') THEN
    CREATE ROLE flowdesk_analyst NOLOGIN;
  END IF;
END
$$;

REVOKE ALL ON ALL TABLES IN SCHEMA public FROM flowdesk_analyst;
GRANT USAGE ON SCHEMA public TO flowdesk_analyst;
GRANT SELECT ON v_ticket_facts, v_daily_ticket_volume, v_agent_performance, v_sla_summary
  TO flowdesk_analyst;
