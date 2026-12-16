-- Migration: AI drafter with human approval (law watch)
-- Run this in Supabase SQL Editor (the GeauxPlans project), after 011.
--
-- A daily job fetches the Louisiana laws the client templates rely on
-- (services/lawWatch.js). When a law changes, or a template has never been
-- reviewed against the current text, AI reviews the template and proposes
-- edits. Nothing changes for clients until an approver accepts the edits and
-- they go through the template manager's draft -> check -> live path.
--
-- GeauxPlans' own store. Nothing here reads or writes GeauxCounsel.

-- The current text of each watched law, as last fetched from legis.la.gov.
CREATE TABLE IF NOT EXISTS law_sources (
  -- e.g. "C.C. art. 1577", "R.S. 40:1151.2"
  citation TEXT PRIMARY KEY,
  -- The legis.la.gov page; found automatically, or set by staff.
  url TEXT,
  -- Who pasted the page link, when staff set it by hand (then it is kept even if a fetch fails).
  url_set_by TEXT,
  text TEXT,
  text_hash TEXT,
  previous_text TEXT,
  -- 'ok' | 'unreachable' | 'not_found' (no page found, or the page shown isn't this law)
  status TEXT NOT NULL DEFAULT 'pending',
  error TEXT,
  fetched_at TIMESTAMPTZ,
  changed_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- One proposed change to one paragraph of one template.
CREATE TABLE IF NOT EXISTS template_law_edits (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  template_name TEXT NOT NULL,
  -- Paragraph number in word/document.xml, and its text when the edit was made.
  -- If the live file no longer has this text there, the edit is stale.
  paragraph_index INTEGER NOT NULL,
  -- 'replace' the paragraph's text, 'insert_after' new paragraph(s), or 'delete' it.
  kind TEXT NOT NULL DEFAULT 'replace' CHECK (kind IN ('replace', 'insert_after', 'delete')),
  -- For insert_after, the text of the paragraph the new one follows.
  original_text TEXT NOT NULL,
  proposed_text TEXT NOT NULL,
  -- 'ai': raised by the daily law check (shown red).
  -- 'human': asked for by a person in the assistant (shown yellow).
  origin TEXT NOT NULL CHECK (origin IN ('ai', 'human')),
  -- An AI edit a person then reworded keeps raised_by_ai = true.
  raised_by_ai BOOLEAN NOT NULL DEFAULT FALSE,
  citations TEXT[] NOT NULL DEFAULT '{}',
  reason TEXT,
  attorney_review BOOLEAN NOT NULL DEFAULT FALSE,
  -- The conversation that shaped this edit: [{ role, text, at, by }].
  history JSONB NOT NULL DEFAULT '[]'::jsonb,
  -- open -> accepted / rejected -> applied (in a released version) | stale
  status TEXT NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'accepted', 'rejected', 'applied', 'stale')),
  created_by TEXT,
  decided_by TEXT,
  decided_at TIMESTAMPTZ,
  applied_version INTEGER,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_template_law_edits_template
  ON template_law_edits(template_name, status);

-- What each template was last reviewed against, so a review runs only when a
-- law or the template changed.
CREATE TABLE IF NOT EXISTS template_law_reviews (
  template_name TEXT PRIMARY KEY,
  -- sha256 of the template file + the law hashes it was reviewed against.
  signature TEXT NOT NULL,
  reviewed_at TIMESTAMPTZ DEFAULT NOW(),
  finding_count INTEGER NOT NULL DEFAULT 0,
  error TEXT
);

-- Which laws each template is checked against. Approvers change this from the
-- editor; the rows below are the starting list, which an attorney should confirm.
CREATE TABLE IF NOT EXISTS template_law_watch (
  template_name TEXT NOT NULL,
  citation TEXT NOT NULL,
  added_by TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  PRIMARY KEY (template_name, citation)
);

INSERT INTO template_law_watch (template_name, citation, added_by)
SELECT t, c, 'initial list'
FROM (VALUES
  ('ClientSimpleWill'), ('SpouseSimpleWill'), ('ClientPourover'), ('SpousePourover')
) AS wills(t)
CROSS JOIN (VALUES
  ('C.C. art. 1493'), ('C.C. art. 1494'), ('C.C. art. 1495'), ('C.C. art. 1574'), ('C.C. art. 1577'), ('C.C. art. 257')
) AS laws(c)
ON CONFLICT DO NOTHING;

INSERT INTO template_law_watch (template_name, citation, added_by)
SELECT t, c, 'initial list'
FROM (VALUES ('GeauxSingleTrust'), ('GeauxJointTrust')) AS trusts(t)
CROSS JOIN (VALUES ('R.S. 9:1752'), ('R.S. 9:1841'), ('C.C. art. 1493')) AS laws(c)
ON CONFLICT DO NOTHING;

INSERT INTO template_law_watch (template_name, citation, added_by)
SELECT t, c, 'initial list'
FROM (VALUES ('ClientFPOA'), ('SpouseFPOA'), ('ClientHPOATemplate'), ('SpouseHPOATemplate')) AS mandates(t)
CROSS JOIN (VALUES ('C.C. art. 2985'), ('C.C. art. 2993'), ('C.C. art. 2997')) AS laws(c)
ON CONFLICT DO NOTHING;

INSERT INTO template_law_watch (template_name, citation, added_by)
VALUES ('ClientHCD', 'R.S. 40:1151.2', 'initial list'), ('SpouseHCD', 'R.S. 40:1151.2', 'initial list')
ON CONFLICT DO NOTHING;

-- The editor's AI chat, one thread per template: [{ role, text, at, by, editIds }].
CREATE TABLE IF NOT EXISTS template_chats (
  template_name TEXT PRIMARY KEY,
  messages JSONB NOT NULL DEFAULT '[]'::jsonb,
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Server-only: the service role bypasses RLS; nobody else gets in.
ALTER TABLE law_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE template_law_edits ENABLE ROW LEVEL SECURITY;
ALTER TABLE template_law_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE template_law_watch ENABLE ROW LEVEL SECURITY;
ALTER TABLE template_chats ENABLE ROW LEVEL SECURITY;
