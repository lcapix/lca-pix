-- migrate-243: activity first (Stage 3, ACT-1 and PER-2; storage changes S4 and S5, approved by Shreya 2026-12-02:
-- "yes to all five storage changes").
--
-- Before: a bill counted only once it was a journal entry in LCAPIX's ledger, and its carbon was found through that
-- entry's lines and dated by the entry's posting date (the run joined bills to journal_entries and journal_lines, and
-- each emission posting pointed at a journal line). A plant that keeps its books in QuickBooks, Excel or nowhere had to
-- do bookkeeping here to get a carbon number, and December's use landed in January's year.
--
-- From here a confirmed bill is activity: its lines are counted by their service period, split by days across months
-- and years, whether or not a journal entry exists. The ledger stays for a company that keeps its books in LCAPIX.

-- ---- S4: where the books are kept ----------------------------------------------------------------------------------
-- 'elsewhere': the company keeps its books outside LCAPIX (an accountant, QuickBooks, Excel, or none). Its bills are
-- activity with no journal entry and the books module is hidden. A company made from now on starts here; a company
-- that exists keeps the value it has ('lcapix' unless it said 'erp'), so its data and screens do not change.
ALTER TABLE org_settings DROP CONSTRAINT org_settings_books_kept_in_check;
ALTER TABLE org_settings ADD CONSTRAINT org_settings_books_kept_in_check CHECK (books_kept_in IN ('lcapix', 'erp', 'elsewhere'));
ALTER TABLE org_settings DROP CONSTRAINT org_settings_books_erp_named;
ALTER TABLE org_settings ADD CONSTRAINT org_settings_books_erp_named CHECK (books_kept_in <> 'erp' OR books_erp IS NOT NULL);
ALTER TABLE org_settings ALTER COLUMN books_kept_in SET DEFAULT 'elsewhere';

-- A bill's journal entry may be empty, unless the company keeps its books in LCAPIX (then every bill is in its ledger).
ALTER TABLE bills ALTER COLUMN entry_id DROP NOT NULL;
CREATE FUNCTION lcapix_bill_entry_kept() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.entry_id IS NULL AND EXISTS (SELECT 1 FROM org_settings s WHERE s.org_id = NEW.org_id AND s.books_kept_in = 'lcapix') THEN
    RAISE EXCEPTION 'bill % has no journal entry, and this company keeps its books in LCAPIX', NEW.bill_number USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER bills__entry_kept BEFORE INSERT OR UPDATE OF entry_id ON bills FOR EACH ROW EXECUTE FUNCTION lcapix_bill_entry_kept();

-- A confirmed bill still changes only by being voided (migrate-200), with two more changes for a bill kept as activity:
-- voided with no reversal (it has no entry to reverse), and given its journal entry when the company turns its books
-- on in LCAPIX (lib/ledger/payables.ts ledgerActivity). Nothing else about the bill changes in either.
CREATE OR REPLACE FUNCTION lcapix_void_only() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE busy boolean; what text := CASE TG_TABLE_NAME WHEN 'bills' THEN 'bill' ELSE 'invoice' END;
        voided boolean; entered boolean := false;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF EXISTS (SELECT 1 FROM organizations WHERE org_id = OLD.org_id) THEN
      RAISE EXCEPTION 'a posted % is never deleted: void it', what USING ERRCODE = 'restrict_violation';
    END IF;
    RETURN OLD;
  END IF;
  voided := NEW.is_void AND NOT OLD.is_void
            AND (NEW.void_entry_id IS NOT NULL OR (TG_TABLE_NAME = 'bills' AND (to_jsonb(OLD) ->> 'entry_id') IS NULL))
            AND (to_jsonb(NEW) - 'is_void' - 'void_entry_id') = (to_jsonb(OLD) - 'is_void' - 'void_entry_id');
  IF TG_TABLE_NAME = 'bills' THEN
    entered := NOT OLD.is_void AND (to_jsonb(OLD) ->> 'entry_id') IS NULL AND (to_jsonb(NEW) ->> 'entry_id') IS NOT NULL
               AND (to_jsonb(NEW) - 'entry_id') = (to_jsonb(OLD) - 'entry_id');
  END IF;
  IF entered THEN
    RETURN NEW;
  END IF;
  IF NOT voided THEN
    RAISE EXCEPTION 'a posted % changes only by being voided', what USING ERRCODE = 'restrict_violation';
  END IF;
  IF TG_TABLE_NAME = 'bills' THEN
    busy := EXISTS (SELECT 1 FROM payment_allocations WHERE bill_id = OLD.bill_id)
         OR EXISTS (SELECT 1 FROM bills WHERE applies_to_bill_id = OLD.bill_id AND NOT is_void);
  ELSE
    busy := EXISTS (SELECT 1 FROM payment_allocations WHERE invoice_id = OLD.invoice_id)
         OR EXISTS (SELECT 1 FROM invoices WHERE applies_to_invoice_id = OLD.invoice_id AND NOT is_void);
  END IF;
  IF busy THEN
    RAISE EXCEPTION 'this % has payments or credits on it: they come off first', what USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END
$$;

-- ---- S5: a posting names its bill line and the month it counts in -------------------------------------------------
-- One live posting per bill line per month (FB-1's reversals kept). source_line_id, the bill's journal line, stays for
-- a bill that has one and is empty for activity with no entry.
ALTER TABLE bill_lines ADD CONSTRAINT bill_lines_bill_line_id_org_id_key UNIQUE (bill_line_id, org_id);
ALTER TABLE emission_postings
  ADD COLUMN bill_line_id integer,
  ADD COLUMN period_month date CHECK (extract(day FROM period_month) = 1),
  ADD FOREIGN KEY (bill_line_id, org_id) REFERENCES bill_lines(bill_line_id, org_id),
  ALTER COLUMN source_line_id DROP NOT NULL;

-- Every posting so far came from a bill line through its journal line (the run's own join): it names that bill line
-- and counts in the month of the entry's posting date, as it did. The next run re-posts it by service period.
UPDATE emission_postings p
   SET bill_line_id = bl.bill_line_id, period_month = date_trunc('month', e.posting_date)::date
  FROM journal_lines jl
  JOIN journal_entries e ON e.entry_id = jl.entry_id AND e.org_id = jl.org_id
  JOIN bills b ON b.entry_id = jl.entry_id AND b.org_id = jl.org_id
  JOIN bill_lines bl ON bl.bill_id = b.bill_id AND bl.org_id = b.org_id
   AND jl.source_line_key = (CASE WHEN b.kind = 'bill' THEN 'Bill ' ELSE 'Credit memo ' END) || b.bill_number || ' line ' || bl.line_no
 WHERE jl.line_id = p.source_line_id AND jl.org_id = p.org_id;

ALTER TABLE emission_postings ALTER COLUMN bill_line_id SET NOT NULL, ALTER COLUMN period_month SET NOT NULL;

DROP INDEX emission_postings__one_live;
DROP INDEX emission_postings__by_line;
CREATE UNIQUE INDEX emission_postings__one_live ON emission_postings (bill_line_id, period_month) WHERE reversed_by_run_id IS NULL;
CREATE INDEX emission_postings__by_line ON emission_postings (org_id, bill_line_id);
CREATE INDEX emission_postings__by_month ON emission_postings (org_id, period_month) WHERE reversed_by_run_id IS NULL;
