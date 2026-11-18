-- migrate-234: a company's workspace for the first demo (finish plan, 2026-11-17).
--
-- One document per company holds its files' readings, its Library, its products (versions, the open draft, canvas
-- positions), its site record, plan choices and forecast assumptions (lib/workspace). Every number shown is computed
-- from these by the engine; no result is stored. The bytes of each file a company drops are kept beside it, once per
-- sha256, so a held file can be read again after the person answers its questions. Moving the document onto the
-- Books tables (the decision of 2026-11-13) comes after the demo.
CREATE TABLE workspaces (
  org_id integer PRIMARY KEY REFERENCES organizations(org_id) ON DELETE CASCADE,
  doc jsonb NOT NULL CHECK (jsonb_typeof(doc) = 'object'),
  updated_at timestamp with time zone NOT NULL DEFAULT now()
);
COMMENT ON TABLE workspaces IS 'One workspace document per company (lib/workspace): files, Library, products, site, plan, forecast';

CREATE TABLE workspace_files (
  org_id integer NOT NULL REFERENCES organizations(org_id) ON DELETE CASCADE,
  sha256 character(64) NOT NULL,
  file_name character varying(255) COLLATE ci NOT NULL,
  bytes bytea NOT NULL,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, sha256)
);
COMMENT ON TABLE workspace_files IS 'The bytes of each file a company dropped, once per sha256, for reading again after an answer';

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['workspaces', 'workspace_files'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY org_isolation ON %I
      USING (org_id = NULLIF(current_setting('app.org_id', true), '')::integer)
      WITH CHECK (org_id = NULLIF(current_setting('app.org_id', true), '')::integer)$p$, t);
  END LOOP;
END
$$;
