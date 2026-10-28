-- migrate-223: the name given to a kept file from its bytes (V2 Phase 11.2).
-- The media type stays the file's own. This column is the finer name.

ALTER TABLE document_files
  ADD COLUMN recognised character varying(40) COLLATE ci NOT NULL DEFAULT 'other';
