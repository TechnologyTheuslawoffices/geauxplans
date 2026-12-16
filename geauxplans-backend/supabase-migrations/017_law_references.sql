-- Migration: follow the law's own references
-- Run this in Supabase SQL Editor (the GeauxPlans project), after 016.
--
-- The law library now also stores laws outside its core scope when a stored law
-- refers to them (any Louisiana code: Civil Code, Code of Civil Procedure, Code of
-- Evidence, Children's Code, Constitution, Revised Statutes) — two levels deep at
-- most — and laws the AI said it needed to prove a claim but wasn't given.
--
-- A review that lacked a law records what it needed and why; once the library has
-- it, the template is reviewed again (at most 2 rounds), and every open change is
-- re-checked against the fuller law. Claims still unproven after that are listed
-- as unresolved for attorney review.

ALTER TABLE law_articles ADD COLUMN IF NOT EXISTS in_scope BOOLEAN NOT NULL DEFAULT TRUE;
-- Which stored laws (or "ai:<template>") led to this one being fetched
ALTER TABLE law_articles ADD COLUMN IF NOT EXISTS referenced_by TEXT[] NOT NULL DEFAULT '{}';

-- [{ citation, claim, paragraph }] the last review needed and didn't have
ALTER TABLE template_law_reviews ADD COLUMN IF NOT EXISTS missing JSONB NOT NULL DEFAULT '[]'::jsonb;
-- Review rounds spent fetching missing laws for the current claims (stops at 2)
ALTER TABLE template_law_reviews ADD COLUMN IF NOT EXISTS rounds INTEGER NOT NULL DEFAULT 0;
-- [{ citation, claim, paragraph }] still unproven after the last round: attorney review
ALTER TABLE template_law_reviews ADD COLUMN IF NOT EXISTS unresolved JSONB NOT NULL DEFAULT '[]'::jsonb;
