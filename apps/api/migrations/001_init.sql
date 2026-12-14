-- FlowDesk core schema: users, auth sessions, tickets and everything that hangs off a ticket.

CREATE TYPE user_role AS ENUM ('admin', 'manager', 'agent', 'customer');
CREATE TYPE ticket_status AS ENUM (
  'new', 'pending_approval', 'approved', 'rejected',
  'in_progress', 'on_hold', 'resolved', 'closed'
);
CREATE TYPE ticket_priority AS ENUM ('low', 'medium', 'high', 'urgent');
CREATE TYPE ticket_category AS ENUM ('hardware', 'software', 'network', 'access', 'billing', 'other');
CREATE TYPE triage_source AS ENUM ('ai', 'rules', 'manual');

-- Keeps updated_at honest without relying on every UPDATE statement to set it.
CREATE FUNCTION set_updated_at() RETURNS trigger AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name          text NOT NULL CHECK (char_length(name) BETWEEN 2 AND 100),
  email         text NOT NULL CHECK (position('@' IN email) > 1),
  password_hash text NOT NULL,
  role          user_role NOT NULL DEFAULT 'customer',
  is_active     boolean NOT NULL DEFAULT true,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_email_lower_key ON users (lower(email));
CREATE INDEX users_role_idx ON users (role) WHERE is_active;
CREATE TRIGGER users_updated_at BEFORE UPDATE ON users
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Refresh tokens are stored hashed and rotated on every use. A reused (already
-- rotated) token revokes the whole family, which stops stolen-token replay.
CREATE TABLE refresh_tokens (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  family_id   uuid NOT NULL,
  token_hash  text NOT NULL UNIQUE,
  expires_at  timestamptz NOT NULL,
  revoked_at  timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  user_agent  text
);
CREATE INDEX refresh_tokens_user_idx ON refresh_tokens (user_id);
CREATE INDEX refresh_tokens_family_idx ON refresh_tokens (family_id);

CREATE SEQUENCE ticket_number_seq START 1001;

CREATE TABLE tickets (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number               integer NOT NULL UNIQUE DEFAULT nextval('ticket_number_seq'),
  code                 text GENERATED ALWAYS AS ('FD-' || number) STORED,
  title                text NOT NULL CHECK (char_length(title) BETWEEN 5 AND 150),
  description          text NOT NULL CHECK (char_length(description) BETWEEN 10 AND 5000),
  category             ticket_category NOT NULL DEFAULT 'other',
  priority             ticket_priority NOT NULL DEFAULT 'medium',
  status               ticket_status NOT NULL DEFAULT 'new',
  requester_id         uuid NOT NULL REFERENCES users (id),
  assignee_id          uuid REFERENCES users (id),
  approved_by          uuid REFERENCES users (id),
  decision_note        text,
  sla_due_at           timestamptz NOT NULL,
  first_response_at    timestamptz,
  resolved_at          timestamptz,
  closed_at            timestamptz,
  triaged_by           triage_source NOT NULL DEFAULT 'manual',
  ai_summary           text,
  ai_suggested_reply   text,
  sla_warning_sent_at  timestamptz,
  sla_breach_sent_at   timestamptz,
  search               tsvector GENERATED ALWAYS AS (
                         setweight(to_tsvector('english', coalesce(title, '')), 'A') ||
                         setweight(to_tsvector('english', coalesce(description, '')), 'B')
                       ) STORED,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX tickets_status_idx ON tickets (status);
CREATE INDEX tickets_requester_idx ON tickets (requester_id, created_at DESC);
CREATE INDEX tickets_assignee_idx ON tickets (assignee_id, status);
CREATE INDEX tickets_created_idx ON tickets (created_at DESC);
CREATE INDEX tickets_search_idx ON tickets USING gin (search);
-- The SLA monitor only ever scans open tickets, so index just those.
CREATE INDEX tickets_open_sla_idx ON tickets (sla_due_at)
  WHERE status IN ('new', 'pending_approval', 'approved', 'in_progress', 'on_hold');
CREATE TRIGGER tickets_updated_at BEFORE UPDATE ON tickets
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE ticket_comments (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id   uuid NOT NULL REFERENCES tickets (id) ON DELETE CASCADE,
  author_id   uuid NOT NULL REFERENCES users (id),
  body        text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 5000),
  is_internal boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ticket_comments_ticket_idx ON ticket_comments (ticket_id, created_at);

CREATE TABLE ticket_attachments (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id      uuid NOT NULL REFERENCES tickets (id) ON DELETE CASCADE,
  uploaded_by    uuid NOT NULL REFERENCES users (id),
  original_name  text NOT NULL,
  stored_name    text NOT NULL UNIQUE,
  mime_type      text NOT NULL,
  size_bytes     integer NOT NULL CHECK (size_bytes > 0),
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ticket_attachments_ticket_idx ON ticket_attachments (ticket_id);

-- Append-only audit trail; drives the ticket timeline in the UI.
CREATE TABLE ticket_events (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  ticket_id   uuid NOT NULL REFERENCES tickets (id) ON DELETE CASCADE,
  actor_id    uuid REFERENCES users (id),
  type        text NOT NULL,
  from_value  text,
  to_value    text,
  note        text,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ticket_events_ticket_idx ON ticket_events (ticket_id, created_at);

CREATE TABLE notifications (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  type        text NOT NULL,
  title       text NOT NULL,
  body        text NOT NULL,
  ticket_id   uuid REFERENCES tickets (id) ON DELETE CASCADE,
  read_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX notifications_user_idx ON notifications (user_id, created_at DESC);
CREATE INDEX notifications_unread_idx ON notifications (user_id) WHERE read_at IS NULL;
