-- migrate-225: a draft records the checks it failed (V2 Phase 11.4).
-- A failed check keeps the draft from being approved.

ALTER TABLE document_drafts
  ADD COLUMN checks jsonb NOT NULL DEFAULT '[]'::jsonb;
