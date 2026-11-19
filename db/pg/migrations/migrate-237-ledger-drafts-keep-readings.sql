-- migrate-237: one review row per file, whatever it becomes (plan 08, P2 step 3). A file V2's readers know (a Green
-- Button bill, a UBL, Peppol or Factur-X invoice) is held as V2's own draft (a bill, credit memo or utility bill, posted
-- by V2's approve), and that same row keeps the intake's reading as evidence. migrate-235 allowed a reading only on a
-- draft that becomes 'reading'; now any draft may keep one, a 'reading' draft must, and a reading always says its kind.
ALTER TABLE document_drafts DROP CONSTRAINT document_drafts_reading_kept;
ALTER TABLE document_drafts ADD CONSTRAINT document_drafts_reading_kept CHECK (
  (reading IS NULL) = (intake_kind IS NULL) AND (becomes <> 'reading' OR reading IS NOT NULL)
);
