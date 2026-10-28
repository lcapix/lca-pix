-- migrate-222: the original file, kept (V2 Phase 11.1, P11-D1).
-- The bytes live in Postgres, capped at 4.5 MB, the platform's request limit.
-- A later store can replace the table; the documents row (hash, name) stays.

CREATE TABLE document_files (
  document_id integer NOT NULL,
  org_id integer NOT NULL REFERENCES organizations(org_id) ON DELETE CASCADE,
  media_type character varying(120) COLLATE ci NOT NULL,
  size_bytes integer NOT NULL CHECK (size_bytes >= 0 AND size_bytes <= 4718592),
  bytes bytea NOT NULL,
  PRIMARY KEY (document_id),
  UNIQUE (document_id, org_id),
  FOREIGN KEY (document_id, org_id) REFERENCES documents(document_id, org_id) ON DELETE CASCADE
);

ALTER TABLE document_files ENABLE ROW LEVEL SECURITY;
ALTER TABLE document_files FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON document_files
  USING (org_id = NULLIF(current_setting('app.org_id', true), '')::integer)
  WITH CHECK (org_id = NULLIF(current_setting('app.org_id', true), '')::integer);
