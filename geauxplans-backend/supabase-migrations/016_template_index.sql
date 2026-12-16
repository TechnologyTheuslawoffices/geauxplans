-- Migration: template index (DOCX templates split by structure, linked to the law library)
-- Run this in Supabase SQL Editor (the GeauxPlans project), after 015.
--
-- services/templateIndex.js stores each paragraph of each live Word template as
-- one record — never cut mid-clause — with a compact header (template, the
-- article/section it sits under, the fields it uses, the laws it cites) and links
-- it to the laws in law_articles that its words match. The law check then reviews
-- a template against the laws that actually govern its text, and a change to one
-- of those laws flags the template.

CREATE TABLE IF NOT EXISTS template_chunks (
  template_name TEXT NOT NULL,
  -- Paragraph number in word/document.xml (the same index edits use)
  paragraph_index INTEGER NOT NULL,
  -- "ARTICLE IV › Disinheritance" — the headings above this paragraph
  breadcrumb TEXT,
  -- The paragraph's text, {[fields]} included
  text TEXT NOT NULL,
  -- Field names it uses and laws it cites explicitly
  fields TEXT[] NOT NULL DEFAULT '{}',
  cites TEXT[] NOT NULL DEFAULT '{}',
  -- Laws linked to it: its explicit citations plus the best keyword matches
  laws TEXT[] NOT NULL DEFAULT '{}',
  -- Words used to match it to the law ("disinherit | legitime | forced ...")
  terms TEXT NOT NULL DEFAULT '',
  header TEXT,
  text_hash TEXT NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  search TSVECTOR GENERATED ALWAYS AS (
    setweight(to_tsvector('english', coalesce(breadcrumb, '')), 'A') ||
    setweight(to_tsvector('english', coalesce(text, '')), 'B')
  ) STORED,
  PRIMARY KEY (template_name, paragraph_index)
);

CREATE INDEX IF NOT EXISTS idx_template_chunks_search ON template_chunks USING GIN (search);
CREATE INDEX IF NOT EXISTS idx_template_chunks_laws ON template_chunks USING GIN (laws);

-- Which file each template was indexed from, so unchanged templates are skipped.
CREATE TABLE IF NOT EXISTS template_index_state (
  template_name TEXT PRIMARY KEY,
  file_hash TEXT NOT NULL,
  chunk_count INTEGER NOT NULL DEFAULT 0,
  indexed_at TIMESTAMPTZ DEFAULT NOW(),
  linked_at TIMESTAMPTZ
);

ALTER TABLE template_chunks ENABLE ROW LEVEL SECURITY;
ALTER TABLE template_index_state ENABLE ROW LEVEL SECURITY;
-- No policies: only the backend (service role) reads and writes.

-- Link every paragraph of one template to its laws: its explicit citations that
-- are in the library, plus up to `per` current articles whose text best matches
-- its terms (rank at least `min_rank`). Returns how many paragraphs got links.
CREATE OR REPLACE FUNCTION link_template_laws(t TEXT, per INTEGER DEFAULT 3, min_rank REAL DEFAULT 0.1)
RETURNS INTEGER
LANGUAGE plpgsql AS $$
DECLARE n INTEGER;
BEGIN
  UPDATE template_chunks c
  SET laws = ARRAY(
    SELECT DISTINCT x FROM (
      SELECT unnest(c.cites) AS x
      INTERSECT SELECT citation FROM law_articles
      UNION
      SELECT m.citation FROM (
        SELECT a.citation, ts_rank_cd(a.search, to_tsquery('english', c.terms)) AS r
        FROM law_articles a
        WHERE c.terms <> '' AND a.status = 'current' AND a.search @@ to_tsquery('english', c.terms)
        ORDER BY r DESC
        LIMIT per
      ) m WHERE m.r >= min_rank
    ) linked
  ),
  updated_at = NOW()
  WHERE c.template_name = t;
  GET DIAGNOSTICS n = ROW_COUNT;
  UPDATE template_index_state SET linked_at = NOW() WHERE template_name = t;
  RETURN n;
END;
$$;

-- Keyword search across all template paragraphs, best first.
CREATE OR REPLACE FUNCTION search_templates(q TEXT, lim INTEGER DEFAULT 10)
RETURNS TABLE (template_name TEXT, paragraph_index INTEGER, header TEXT, laws TEXT[], snippet TEXT, rank REAL)
LANGUAGE sql STABLE AS $$
  WITH query AS (SELECT websearch_to_tsquery('english', q) AS tsq)
  SELECT c.template_name, c.paragraph_index, c.header, c.laws,
         ts_headline('english', c.text, query.tsq, 'MaxWords=35, MinWords=12, StartSel=, StopSel='),
         ts_rank_cd(c.search, query.tsq) AS rank
  FROM template_chunks c, query
  WHERE c.search @@ query.tsq
  ORDER BY rank DESC
  LIMIT lim;
$$;
