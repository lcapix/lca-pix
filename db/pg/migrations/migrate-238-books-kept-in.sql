-- migrate-238: where the company keeps its books (plan 08 P4). A company that keeps them in an ERP (SAP, say) reads its
-- records into LCAPIX, and LCAPIX's own ledger screens are read-only for it: no hand entries, chart changes, bank,
-- payments, opening balances or period close here (lib/ledger/http.ts refuses them). A company without one keeps
-- its books in LCAPIX, as V2 always has. Stated by the person on Settings; never inferred.
ALTER TABLE org_settings ADD COLUMN books_kept_in text COLLATE ci NOT NULL DEFAULT 'lcapix' CHECK (books_kept_in IN ('lcapix', 'erp'));
ALTER TABLE org_settings ADD COLUMN books_erp text COLLATE ci CHECK (books_erp IS NULL OR length(btrim(books_erp)) BETWEEN 1 AND 60);
ALTER TABLE org_settings ADD CONSTRAINT org_settings_books_erp_named CHECK (books_kept_in = 'lcapix' OR books_erp IS NOT NULL);
