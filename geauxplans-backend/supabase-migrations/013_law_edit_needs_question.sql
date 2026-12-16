-- AI drafter: a proposed change may add a merge field that no interview
-- question fills yet (services/interviewMap.js). It is kept, flagged with those
-- field names, and cannot be accepted until the interview asks for them.
alter table template_law_edits
  add column if not exists needs_question text[] not null default '{}';
