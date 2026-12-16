-- Migration: Interview Designer
-- Run this in Supabase SQL Editor (the GeauxPlans project).
--
-- Staff edit the client interview (the question lists in
-- geauxplans-react/src/interview) in the Interview Designer. Each save is a
-- DRAFT version holding the whole interview; "Make live" releases it and the
-- client interview loads it instead of the lists shipped with the app. Releasing
-- another version, or going back to the built-in lists, retires the current one,
-- so history is never deleted.
--
-- content = { "interview": <interview.json>, "pages": { "<page key>": <page list>, ... } }

CREATE TABLE IF NOT EXISTS interview_versions (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  version INTEGER NOT NULL UNIQUE CHECK (version > 0),
  content JSONB NOT NULL,
  note TEXT,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'released', 'retired')),
  created_by TEXT,
  released_by TEXT,
  released_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- At most one live version.
CREATE UNIQUE INDEX IF NOT EXISTS idx_interview_versions_one_live
  ON interview_versions((true)) WHERE status = 'released';

ALTER TABLE interview_versions ENABLE ROW LEVEL SECURITY;
-- No policies: only the backend (service role) reads and writes.
