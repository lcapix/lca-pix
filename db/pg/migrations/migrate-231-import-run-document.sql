-- migrate-231: each import record points at the text kept from its file.
--
-- Save keeps the file's text in case_documents (POST /api/cases/:id/documents),
-- a separate request after the import, and nothing tied that text to the
-- import_runs row 2f writes. So "From the files" could list a file but not
-- show what was read from it, and matching by file name would be a guess (the
-- same file can be imported twice). The upload now names its import, and the
-- row keeps the document's id. Deleting the text leaves the record.

ALTER TABLE import_runs
  ADD COLUMN document_id integer REFERENCES case_documents(document_id) ON DELETE SET NULL;

CREATE INDEX import_runs__idx_document ON import_runs (document_id);

COMMENT ON COLUMN import_runs.document_id IS 'The text kept from this import''s file (case_documents), if it was kept';
