-- migrate-201: exact money (V2 Phase 2b, RIGOUR.md 2.5, decided 2026-10-22).
--
-- A step's costs are per unit of product, so they are often under a cent:
-- numeric(15,2) rounded them away (0.0021 kWh of electricity at $0.0862 is
-- $0.00018102, stored as $0.00). Unit costs and rates now keep eight places,
-- numeric(21,8): ARCHITECTURE.md 5 asks for eight, and 21 digits keep the
-- thirteen before the point numeric(15,2) had, so this only widens. Ledger
-- amounts (Phase 2c) keep two. A cost basis rate was double precision,
-- binary and inexact, with USD named only in a comment: it is exact now, with
-- a currency on the row. A cached rate kept four places ($0.10324 read back
-- as $0.1032). Widening loses nothing already stored; a basis rate keeps its
-- first eight places.
--
-- A basis driver_quantity stays double precision: it is a quantity, not
-- money (RIGOUR.md 2.5 lets quantities be floating point), and a driver can
-- be far smaller than 1e-8.

ALTER TABLE component
  ALTER COLUMN opex TYPE numeric(21,8),
  ALTER COLUMN capex TYPE numeric(21,8),
  ALTER COLUMN labor_cost TYPE numeric(21,8),
  ALTER COLUMN energy_cost TYPE numeric(21,8),
  ALTER COLUMN transportation_cost TYPE numeric(21,8),
  ALTER COLUMN material_cost TYPE numeric(21,8),
  ALTER COLUMN equipment_cost TYPE numeric(21,8),
  ALTER COLUMN overhead_cost TYPE numeric(21,8);

ALTER TABLE component_cost_basis
  ALTER COLUMN rate TYPE numeric(21,8),
  ADD COLUMN currency character(3) COLLATE ci NOT NULL DEFAULT 'USD' CHECK ((currency COLLATE "C") ~ '^[A-Z]{3}$');

COMMENT ON COLUMN component_cost_basis.rate IS 'per driver_unit, in currency';

ALTER TABLE cost_rates ALTER COLUMN rate_value TYPE numeric(21,8);
