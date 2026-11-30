-- BroBots Lead Flow (white-label). One database, many clients: every row carries `client`.
-- Run once on a fresh Postgres (Neon). Safe to re-run.

CREATE TABLE IF NOT EXISTS lf_clients (
  slug            TEXT PRIMARY KEY,
  name            TEXT NOT NULL,
  cities          TEXT[] NOT NULL DEFAULT '{}',   -- territory; empty = no city filter
  mailing_address TEXT,                            -- printed in every outreach footer
  approvers       TEXT[] NOT NULL DEFAULT '{Jessie}',
  banned_words    TEXT[] NOT NULL DEFAULT '{}',    -- templates containing these are rejected
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS lf_contacts (
  id              SERIAL PRIMARY KEY,
  client          TEXT NOT NULL REFERENCES lf_clients (slug),
  email           TEXT NOT NULL,
  name            TEXT,
  business        TEXT,
  city            TEXT,
  source          TEXT NOT NULL DEFAULT 'manual',
  unsubscribed    BOOLEAN NOT NULL DEFAULT FALSE,
  unsubscribed_at TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (client, email)
);

CREATE TABLE IF NOT EXISTS lf_templates (
  id              SERIAL PRIMARY KEY,
  client          TEXT NOT NULL REFERENCES lf_clients (slug),
  name            TEXT NOT NULL,
  subject_options TEXT[] NOT NULL DEFAULT '{}',
  body            TEXT NOT NULL,
  cta             TEXT NOT NULL DEFAULT '',
  status          TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','approved','retired')),
  created_by      TEXT NOT NULL DEFAULT 'Muse',
  approved_by     TEXT,
  approved_at     TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS lf_senders (
  id          SERIAL PRIMARY KEY,
  client      TEXT NOT NULL REFERENCES lf_clients (slug),
  from_name   TEXT NOT NULL,
  from_email  TEXT NOT NULL,
  daily_cap   INTEGER NOT NULL DEFAULT 40 CHECK (daily_cap >= 0),
  status      TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused')),
  UNIQUE (client, from_email)
);

CREATE TABLE IF NOT EXISTS lf_outreach_log (
  id           SERIAL PRIMARY KEY,
  client       TEXT NOT NULL REFERENCES lf_clients (slug),
  contact_id   INTEGER NOT NULL REFERENCES lf_contacts (id),
  template_id  INTEGER NOT NULL REFERENCES lf_templates (id),
  sender_id    INTEGER NOT NULL REFERENCES lf_senders (id),
  resend_id    TEXT,
  status       TEXT NOT NULL CHECK (status IN ('pending','sent','failed')),
  sent_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (contact_id, template_id)   -- one email per contact per template, claimed BEFORE sending
);
CREATE INDEX IF NOT EXISTS lf_outreach_log_day ON lf_outreach_log (client, sent_at);

CREATE TABLE IF NOT EXISTS lf_reels (
  id          SERIAL PRIMARY KEY,
  client      TEXT NOT NULL REFERENCES lf_clients (slug),
  title       TEXT NOT NULL,
  file_url    TEXT NOT NULL,
  caption     TEXT NOT NULL,
  status      TEXT NOT NULL DEFAULT 'ready' CHECK (status IN ('ready','promote','retired')),
  created_by  TEXT NOT NULL DEFAULT 'Muse',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (client, file_url)
);

CREATE TABLE IF NOT EXISTS lf_posts (
  id             SERIAL PRIMARY KEY,
  client         TEXT NOT NULL REFERENCES lf_clients (slug),
  reel_id        INTEGER NOT NULL REFERENCES lf_reels (id),
  platform       TEXT NOT NULL DEFAULT 'tiktok',
  scheduled_for  TIMESTAMPTZ NOT NULL,
  buffer_post_id TEXT,
  status         TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','scheduled','posted','failed')),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS lf_reel_stats (
  id          SERIAL PRIMARY KEY,
  reel_id     INTEGER NOT NULL REFERENCES lf_reels (id),
  views       INTEGER NOT NULL DEFAULT 0,
  likes       INTEGER NOT NULL DEFAULT 0,
  shares      INTEGER NOT NULL DEFAULT 0,
  saves       INTEGER NOT NULL DEFAULT 0,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
