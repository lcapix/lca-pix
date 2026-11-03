-- migrate-226: a held draft is reviewed and edited before it is approved
-- (V2 Phase 11.6 and 11.7). The document's own total is kept, so an edited
-- draft is checked against it. A utility bill's draft holds its meter and
-- service period. A line remembers the bill whose account and cost centre
-- were offered for it (the vendor's last bill).

ALTER TABLE document_drafts
  ADD COLUMN stated_total numeric(18,2),
  ADD COLUMN meter_id integer,
  ADD COLUMN service_start date,
  ADD COLUMN service_end date,
  ADD COLUMN edited_by integer,
  ADD COLUMN edited_at timestamp with time zone,
  ADD CONSTRAINT document_drafts_meter_fk FOREIGN KEY (meter_id, org_id) REFERENCES meters(meter_id, org_id),
  ADD CONSTRAINT document_drafts_service_period CHECK ((service_start IS NULL) = (service_end IS NULL) AND (service_start IS NULL OR service_start <= service_end));

ALTER TABLE document_draft_lines
  ADD COLUMN suggested_from integer,
  ADD CONSTRAINT document_draft_lines_suggested_fk FOREIGN KEY (suggested_from, org_id) REFERENCES bills(bill_id, org_id);

-- The history gains an edit. Same replacement as migrate-224.
DO $$
DECLARE cname text;
BEGIN
  SELECT conname INTO cname FROM pg_constraint
   WHERE conrelid = 'books_events'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%entry.posted%';
  EXECUTE format('ALTER TABLE books_events DROP CONSTRAINT %I', cname);
END
$$;
ALTER TABLE books_events ADD CONSTRAINT books_events_action_check CHECK (action IN (
  'entry.posted', 'entry.reversed', 'bill.voided', 'invoice.voided', 'bank.matched',
  'period.closed', 'period.reopened', 'account.created', 'account.changed', 'settings.changed',
  'year.closed', 'year.reopened', 'draft.approved', 'draft.rejected', 'draft.edited'));
