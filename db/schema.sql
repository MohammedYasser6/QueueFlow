-- QueueFlow database schema (PostgreSQL 16).
-- Layer: data. Single source of truth for users, sessions, tickets, counters and the outbox (ADR-002).
-- Loaded automatically by the db container on first start (docker-entrypoint-initdb.d).

CREATE TABLE users (
  id            SERIAL PRIMARY KEY,
  username      TEXT NOT NULL UNIQUE,
  email         TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL CHECK (role IN ('STUDENT', 'EMPLOYEE', 'MANAGER')),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- [QA-03] Why: server-side sessions so a session can be revoked at once and nothing
-- sensitive is stored in the browser (ADR-005). The cookie only carries this random id.
CREATE TABLE sessions (
  id         TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL
);

-- One row only. Locking this row is the deliberate serialisation point that hands out
-- ticket numbers in order (design section 5.5).
CREATE TABLE office_settings (
  id                 INTEGER PRIMARY KEY CHECK (id = 1),
  entry_open         BOOLEAN NOT NULL DEFAULT TRUE,
  next_ticket_number INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE counters (
  id          INTEGER PRIMARY KEY,
  name        TEXT NOT NULL,
  active      BOOLEAN NOT NULL DEFAULT TRUE,
  employee_id INTEGER UNIQUE REFERENCES users(id)
);

CREATE TABLE tickets (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_number INTEGER NOT NULL UNIQUE,
  student_id    INTEGER NOT NULL REFERENCES users(id),
  status        TEXT NOT NULL CHECK (status IN
                  ('WAITING', 'CALLED', 'IN_SERVICE', 'COMPLETED', 'CANCELED', 'NO_SHOW')),
  counter_id    INTEGER REFERENCES counters(id),
  -- Incremented every time the ticket is called; the worker uses it to detect stale alerts (QA-04).
  call_version  INTEGER NOT NULL DEFAULT 0,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  called_at     TIMESTAMPTZ,
  started_at    TIMESTAMPTZ,
  completed_at  TIMESTAMPTZ,
  canceled_at   TIMESTAMPTZ,
  -- A called or in-service ticket must belong to a counter.
  CHECK (status NOT IN ('CALLED', 'IN_SERVICE') OR counter_id IS NOT NULL)
);

-- [QA-02] Why: the database itself forbids a second active ticket for the same student,
-- even if application code has a bug or a client retries the join.
CREATE UNIQUE INDEX one_active_ticket_per_student
  ON tickets (student_id)
  WHERE status IN ('WAITING', 'CALLED', 'IN_SERVICE');

-- [QA-02] Why: the database itself forbids one counter holding two tickets at once,
-- so a double assignment cannot be committed.
CREATE UNIQUE INDEX one_active_ticket_per_counter
  ON tickets (counter_id)
  WHERE status IN ('CALLED', 'IN_SERVICE');

-- Fast lookup of the earliest WAITING ticket for call-next (FIFO by ticket number).
CREATE INDEX waiting_tickets_in_order
  ON tickets (ticket_number)
  WHERE status = 'WAITING';

-- [QA-04] Why: transactional outbox. A row is inserted in the SAME transaction that sets a
-- ticket to CALLED, so an acknowledged call can never lose its email alert (ADR-003).
-- Only the ticket id is stored, not the email address.
CREATE TABLE notification_outbox (
  id              BIGSERIAL PRIMARY KEY,
  ticket_id       UUID NOT NULL REFERENCES tickets(id),
  call_version    INTEGER NOT NULL,
  status          TEXT NOT NULL DEFAULT 'PENDING'
                    CHECK (status IN ('PENDING', 'SENT', 'SUPPRESSED', 'FAILED')),
  attempts        INTEGER NOT NULL DEFAULT 0,
  next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_error      TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  sent_at         TIMESTAMPTZ,
  -- One alert per call of a ticket.
  UNIQUE (ticket_id, call_version)
);

CREATE INDEX pending_alerts_due
  ON notification_outbox (next_attempt_at)
  WHERE status = 'PENDING';
