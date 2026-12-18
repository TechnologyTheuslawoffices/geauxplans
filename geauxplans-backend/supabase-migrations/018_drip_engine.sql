-- Migration: Drip engine (nurture emails), services/drip/*
-- Run this in Supabase SQL Editor
--
-- GeauxPlans sends its own nurture emails (docs/nurture-funnel.md). Events come
-- in from leads, Stripe and submissions; they start and stop enrollments; a
-- cron every 15 minutes sends whatever step is due.

-- One row per email address the engine has heard of.
CREATE TABLE IF NOT EXISTS drip_contacts (
  email TEXT PRIMARY KEY,                      -- lowercased, trimmed
  first_name TEXT,
  unsubscribe_token UUID NOT NULL DEFAULT gen_random_uuid() UNIQUE,
  unsubscribed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Every event received. dedupe_key makes repeats (Stripe redelivery, a plan
-- saved twice) no-ops; events without one are always recorded.
CREATE TABLE IF NOT EXISTS drip_events (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  event TEXT NOT NULL,
  email TEXT NOT NULL,
  dedupe_key TEXT UNIQUE,
  payload JSONB DEFAULT '{}'::jsonb,
  occurred_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_drip_events_email ON drip_events(email, event);

-- A contact's run through one sequence (and, for "Finish your plan", one plan).
-- branch is '' for sequences that do not branch.
CREATE TABLE IF NOT EXISTS drip_enrollments (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  email TEXT NOT NULL,
  sequence_id TEXT NOT NULL,
  branch TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active',      -- active | stopped | completed
  cycle INT NOT NULL DEFAULT 0,               -- repeating sequences: which year
  cycle_started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  next_step INT NOT NULL DEFAULT 0,           -- index into the sequence's steps
  next_send_at TIMESTAMPTZ,                   -- null once stopped/completed
  stop_reason TEXT,
  started_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE (email, sequence_id, branch)
);
CREATE INDEX IF NOT EXISTS idx_drip_enrollments_due ON drip_enrollments(next_send_at)
  WHERE status = 'active';

-- Every email sent, skipped or failed. The unique key is claimed BEFORE the
-- email goes out, so two overlapping runs can never send the same step twice.
CREATE TABLE IF NOT EXISTS drip_sends (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  enrollment_id UUID NOT NULL REFERENCES drip_enrollments(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  step_key TEXT NOT NULL,                     -- '<cycle>:<step id>', e.g. '0:A2'
  template TEXT NOT NULL,
  subject TEXT,
  status TEXT NOT NULL,                       -- sending | sent | failed | skipped
  provider_id TEXT,
  error TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE (enrollment_id, step_key)
);
CREATE INDEX IF NOT EXISTS idx_drip_sends_email ON drip_sends(email);
CREATE INDEX IF NOT EXISTS idx_drip_sends_created ON drip_sends(created_at);

ALTER TABLE drip_contacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE drip_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE drip_enrollments ENABLE ROW LEVEL SECURITY;
ALTER TABLE drip_sends ENABLE ROW LEVEL SECURITY;

-- Backend service role only: these hold contact details.
CREATE POLICY "Service role only for drip_contacts" ON drip_contacts
  FOR ALL USING (auth.role() = 'service_role');
CREATE POLICY "Service role only for drip_events" ON drip_events
  FOR ALL USING (auth.role() = 'service_role');
CREATE POLICY "Service role only for drip_enrollments" ON drip_enrollments
  FOR ALL USING (auth.role() = 'service_role');
CREATE POLICY "Service role only for drip_sends" ON drip_sends
  FOR ALL USING (auth.role() = 'service_role');

COMMENT ON TABLE drip_enrollments IS 'Nurture email sequences per contact (services/drip/engine.js)';
