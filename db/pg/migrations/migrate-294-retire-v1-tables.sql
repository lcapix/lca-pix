-- migrate-294: V1's study and import tables leave V2 (doc 18; Shreya 2026-12-14, "yes keep it with the books and go").
--
-- Doc 12 section 9.5 named them "retire": no V2 screen reads or writes them. Their code (V1's /project pages, the
-- project, case, component, flow, assessment, comparison, insight, held-line and ingest apply/preview routes, the V1
-- engine and its helpers) left in the same change. V1 on main and its own database are not touched.
--
-- Dropped (21):
--   V1 study (16)   project, project_members, project_pins, permissions, case_table, component, component_cost_basis,
--                   flows, flow_factor_overrides, assessment_runs, assessment_results, comparison_runs,
--                   comparison_results, comparison_metadata, insight_cache, lcia_gwp_vintage
--   V1 import (4)   import_column_maps, import_runs, import_held_lines, case_documents
--   replaced (1)    should_cost_sheets (its code had no callers)
--
-- Kept with the books (doc 12's hide group), though doc 12 listed or found them for retiring:
--   scope2_instruments   a plant's renewable certificates for market-based scope 2
--   scenario_overrides   the books forecast's scenario overrides (an account, a cost centre, a month range)
--
-- No kept table has a foreign key into these, and no view reads them (checked 2026-12-14). Their row-security rules,
-- triggers, sequences and keys out go with them. The order is children first and there is no CASCADE, so a
-- dependency missed here stops this migration instead of taking something else with it.
--
-- The three functions migrate-200 made for projects go too: lcapix_project_org and lcapix_member_joins_org (the
-- triggers that put a project, and a project's member, in an organisation) and lcapix_backfill_orgs (a one-time
-- backfill that reads project).

DROP TABLE assessment_results;
DROP TABLE comparison_metadata;
DROP TABLE comparison_results;
DROP TABLE comparison_runs;
DROP TABLE component_cost_basis;
DROP TABLE flow_factor_overrides;
DROP TABLE import_column_maps;
DROP TABLE import_held_lines;
DROP TABLE import_runs;
DROP TABLE insight_cache;
DROP TABLE lcia_gwp_vintage;
DROP TABLE project_members;
DROP TABLE project_pins;
DROP TABLE should_cost_sheets;
DROP TABLE assessment_runs;
DROP TABLE case_documents;
DROP TABLE flows;
DROP TABLE permissions;
DROP TABLE component;
DROP TABLE case_table;
DROP TABLE project;

DROP FUNCTION lcapix_project_org();
DROP FUNCTION lcapix_member_joins_org();
DROP FUNCTION lcapix_backfill_orgs();
