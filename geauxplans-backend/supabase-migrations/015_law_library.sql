-- Migration: Louisiana law library (knowledge base)
-- Run this in Supabase SQL Editor (the GeauxPlans project), after 014.
--
-- The law GeauxPlans' AI reads comes from one place: the Louisiana Legislature's
-- own site, legis.la.gov. A scheduled crawl (services/lawLibrary.js, daily cron)
-- stores each Civil Code article / Revised Statutes section in scope as one row,
-- split by the law's own structure (one article = one record), with a short
-- header for retrieval (citation, heading, where it sits, last amendment, the
-- defined terms it uses, what its cross-references cover). Every change to the
-- government text is logged; the old text is kept.
--
-- Search is keyword-first: exact citation lookup, then Postgres full-text search
-- (search_law below). No embeddings yet.

CREATE TABLE IF NOT EXISTS law_articles (
  -- "C.C. art. 1577", "R.S. 9:1725"
  citation TEXT PRIMARY KEY,
  -- 'CC' (Civil Code) | 'RS' (Revised Statutes)
  code TEXT NOT NULL,
  -- R.S. title ("9"); null for the Civil Code
  title_no TEXT,
  -- "1577", "1725", "1151.2"
  number TEXT NOT NULL,
  -- Zero-padded for ordering ("CC|0000001577.000")
  sort_key TEXT NOT NULL,
  -- legis.la.gov document id (Law.aspx?d=...) and the page it came from
  doc_id TEXT,
  source_url TEXT NOT NULL,
  heading TEXT,
  -- Where it sits (Book > Title > Chapter > Section), when the site shows it
  breadcrumb TEXT,
  -- The law's text, without its heading or history note
  body TEXT NOT NULL DEFAULT '',
  -- The amendment history as printed ("Acts 1997, No. 1421, §1, eff. July 1, 1999. ...")
  history TEXT,
  -- The most recent act in the history ("Acts 2025, No. 123")
  last_act TEXT,
  status TEXT NOT NULL DEFAULT 'current' CHECK (status IN ('current', 'repealed')),
  -- [{ term, definition, source }] for defined terms this text uses
  defined_terms JSONB NOT NULL DEFAULT '[]'::jsonb,
  -- Citations this text refers to
  cross_refs TEXT[] NOT NULL DEFAULT '{}',
  -- The compact header prepended when the AI reads this article
  header TEXT,
  text_hash TEXT NOT NULL,
  previous_body TEXT,
  previous_history TEXT,
  first_seen_at TIMESTAMPTZ DEFAULT NOW(),
  fetched_at TIMESTAMPTZ DEFAULT NOW(),
  changed_at TIMESTAMPTZ,
  search TSVECTOR GENERATED ALWAYS AS (
    setweight(to_tsvector('english', coalesce(citation, '') || ' ' || coalesce(heading, '')), 'A') ||
    setweight(to_tsvector('english', coalesce(body, '')), 'B') ||
    setweight(to_tsvector('english', coalesce(breadcrumb, '') || ' ' || coalesce(history, '')), 'C')
  ) STORED
);

CREATE INDEX IF NOT EXISTS idx_law_articles_search ON law_articles USING GIN (search);
CREATE INDEX IF NOT EXISTS idx_law_articles_sort ON law_articles (sort_key);
CREATE INDEX IF NOT EXISTS idx_law_articles_doc ON law_articles (doc_id);
CREATE INDEX IF NOT EXISTS idx_law_articles_fetched ON law_articles (fetched_at);

-- Every change the crawl saw in the government text.
CREATE TABLE IF NOT EXISTS law_changes (
  id BIGSERIAL PRIMARY KEY,
  citation TEXT NOT NULL,
  -- 'new' (first seen) | 'changed' | 'repealed' | 'restored'
  kind TEXT NOT NULL,
  old_hash TEXT,
  new_hash TEXT,
  last_act TEXT,
  detected_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_law_changes_citation ON law_changes (citation, detected_at DESC);
CREATE INDEX IF NOT EXISTS idx_law_changes_at ON law_changes (detected_at DESC);

-- Crawl state: pages still to visit, pages seen, table-of-contents starting points,
-- and the last run's outcome. Small JSON values keyed by name.
CREATE TABLE IF NOT EXISTS law_crawl (
  key TEXT PRIMARY KEY,
  value JSONB NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE law_articles ENABLE ROW LEVEL SECURITY;
ALTER TABLE law_changes ENABLE ROW LEVEL SECURITY;
ALTER TABLE law_crawl ENABLE ROW LEVEL SECURITY;
-- No policies: only the backend (service role) reads and writes.

-- Keyword search, best first. `q` is plain words or quoted phrases.
CREATE OR REPLACE FUNCTION search_law(q TEXT, lim INTEGER DEFAULT 8)
RETURNS TABLE (citation TEXT, heading TEXT, header TEXT, status TEXT, snippet TEXT, rank REAL)
LANGUAGE sql STABLE AS $$
  WITH query AS (SELECT websearch_to_tsquery('english', q) AS tsq)
  SELECT a.citation, a.heading, a.header, a.status,
         ts_headline('english', a.body, query.tsq, 'MaxWords=35, MinWords=12, MaxFragments=2, FragmentDelimiter=" … "'),
         ts_rank_cd(a.search, query.tsq) AS rank
  FROM law_articles a, query
  WHERE a.search @@ query.tsq
  ORDER BY rank DESC, a.sort_key
  LIMIT lim;
$$;
