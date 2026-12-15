-- Migration: Word template manager
-- Run this in Supabase SQL Editor (the GeauxPlans project).
--
-- Staff upload new versions of the Word templates the document engine drafts
-- from (backend data/templates/*.docx). An upload is a DRAFT until someone
-- releases it; the released version replaces the shipped file for every plan
-- drafted afterwards. Releasing another version, or going back to the built-in
-- file, retires the current one, so history is never deleted.
--
-- This is GeauxPlans' own store. Nothing here reads or writes GeauxCounsel.
--
-- The files themselves live in the private storage bucket "doc-templates"
-- (created below), at <template_name>/v<version>.docx.

CREATE TABLE IF NOT EXISTS doc_template_versions (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  -- File name under data/templates without ".docx", e.g. "ClientWill".
  template_name TEXT NOT NULL,
  version INTEGER NOT NULL CHECK (version > 0),
  storage_path TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  note TEXT,
  -- What the upload check found: { ok, problems: [...], warnings: [...], fields: {...} }.
  check_report JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'released', 'retired')),
  uploaded_by TEXT,
  released_by TEXT,
  released_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE (template_name, version)
);

-- At most one live version per template.
CREATE UNIQUE INDEX IF NOT EXISTS idx_doc_template_versions_one_live
  ON doc_template_versions(template_name) WHERE status = 'released';

CREATE INDEX IF NOT EXISTS idx_doc_template_versions_status ON doc_template_versions(status);

ALTER TABLE doc_template_versions ENABLE ROW LEVEL SECURITY;

-- Backend service role only. Templates are firm work product; the anon key
-- must not be able to list or read them.
DROP POLICY IF EXISTS "Service role only for doc_template_versions" ON doc_template_versions;
CREATE POLICY "Service role only for doc_template_versions" ON doc_template_versions
  FOR ALL USING (auth.role() = 'service_role');

-- Private bucket for the uploaded files. No storage policies are added, so only
-- the service role can read or write it.
INSERT INTO storage.buckets (id, name, public)
VALUES ('doc-templates', 'doc-templates', FALSE)
ON CONFLICT (id) DO NOTHING;

-- Make a version live: retire the current one and release this one in one step,
-- so drafting never sees two live versions or none in between.
CREATE OR REPLACE FUNCTION release_doc_template_version(p_template TEXT, p_version INTEGER, p_by TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  UPDATE doc_template_versions SET status = 'retired'
    WHERE template_name = p_template AND status = 'released';
  UPDATE doc_template_versions
    SET status = 'released', released_by = p_by, released_at = NOW()
    WHERE template_name = p_template AND version = p_version;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'No version % of %', p_version, p_template;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION release_doc_template_version(TEXT, INTEGER, TEXT) FROM PUBLIC, anon, authenticated;
