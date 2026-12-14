/**
 * Schema invariants of the Postgres schema (db/pg/000-schema.sql, the MySQL
 * schema at migration 042), on the suite's fresh database. Each expectation
 * names the audit finding or the code path that depends on it. Index names
 * carry their table (<table>__<name>), as Postgres names are per schema.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connect, rows } from './support/db';

let conn: Awaited<ReturnType<typeof connect>>;

beforeAll(async () => {
  conn = await connect();
});
afterAll(async () => {
  await conn?.end();
});

async function column(table: string, name: string) {
  const [c] = await rows<any>(
    conn,
    `SELECT data_type, format_type(a.atttypid, a.atttypmod) AS full_type, c.is_nullable, c.column_default, c.collation_name
       FROM information_schema.columns c
       JOIN pg_attribute a ON a.attrelid = ('public.' || quote_ident(c.table_name))::regclass AND a.attname = c.column_name
      WHERE c.table_schema = 'public' AND c.table_name = ? AND c.column_name = ?`,
    [table, name],
  );
  return c as { data_type: string; full_type: string; is_nullable: 'YES' | 'NO'; column_default: string | null; collation_name: string | null } | undefined;
}

/** V1's study and import tables, dropped by migrate-294 (doc 18); V1 on main keeps its own database. */
const RETIRED_TABLES = [
  'project', 'project_members', 'project_pins', 'permissions', 'case_table', 'component', 'component_cost_basis', 'flows',
  'flow_factor_overrides', 'assessment_runs', 'assessment_results', 'comparison_runs', 'comparison_results',
  'comparison_metadata', 'insight_cache', 'lcia_gwp_vintage', 'import_column_maps', 'import_runs', 'import_held_lines',
  'case_documents', 'should_cost_sheets',
];

/** Every table the app, the migrations or the runner uses. */
const EXPECTED_TABLES = [
  'account', 'audit_log', 'cost_rates',
  'driver_impact_factors', 'impact_categories', 'integration_log', 'process_template_flows', 'process_templates', 'schema_migrations', 'substances',
];

/**
 * Unique keys the code relies on. [table, index, columns in order].
 * Upserts (ON CONFLICT) on the factor key and the cost-rate key need them;
 * signup needs email/username.
 */
const EXPECTED_UNIQUE: [string, string, string[]][] = [
  ['account', 'email', ['email']],
  ['account', 'username', ['username']],
  ['driver_impact_factors', 'unique_substance_category_method_region', ['substance_id', 'category_id', 'method_name', 'geographic_scope']],
  ['substances', 'substance_name', ['substance_name']],
  ['impact_categories', 'category_name', ['category_name']],
  ['cost_rates', 'unique_rate', ['rate_type', 'rate_key', 'region_code', 'effective_date']],
  ['process_templates', 'process_templates_name_uq', ['template_name']],
  ['schema_migrations', 'PRIMARY', ['filename']],
];

/** Lookup indexes on the hot paths (tree loads, flow loads, run lists, factor selection). */
const EXPECTED_INDEXES: [string, string, string[]][] = [
  ['driver_impact_factors', 'idx_method_category', ['method_name', 'category_id']],
  ['driver_impact_factors', 'idx_substance', ['substance_id']],
  ['substances', 'substances_created_by_idx', ['created_by']],
  ['process_template_flows', 'process_template_flows_template_idx', ['template_id']],
];

/** [table, column, referenced table, ON DELETE rule]. */
const EXPECTED_FKS: [string, string, string, string][] = [
  // migrate-202 (the ledger): deleting an organisation removes its books; the
  // composite keys (entry and account, both with org_id) keep a line inside
  // its own organisation.
  ['gl_accounts', 'org_id', 'organizations', 'CASCADE'],
  ['journal_entries', 'org_id', 'organizations', 'CASCADE'],
  ['journal_lines', 'org_id', 'organizations', 'CASCADE'],
  ['journal_lines', 'entry_id', 'journal_entries', 'CASCADE'],
  ['journal_lines', 'account_id', 'gl_accounts', 'NO ACTION'],
  ['journal_entries', 'period_id', 'fiscal_periods', 'NO ACTION'],
  // migrate-203 (demarcation): a line's centre and facility, inside its organisation.
  ['journal_lines', 'cost_center_id', 'cost_centers', 'NO ACTION'],
  ['cost_centers', 'facility_id', 'facilities', 'CASCADE'],
  ['meters', 'facility_id', 'facilities', 'CASCADE'],
  ['plant_accounts', 'account_id', 'gl_accounts', 'NO ACTION'],
  ['driver_impact_factors', 'substance_id', 'substances', 'RESTRICT'],
  ['process_template_flows', 'template_id', 'process_templates', 'CASCADE'],
];

describe('schema after the baseline and every migration', () => {
  it('has every expected table', async () => {
    const tables = await rows<any>(conn, `SELECT table_name AS name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`);
    expect(tables.map((t) => t.name)).toEqual(expect.arrayContaining(EXPECTED_TABLES));
  });

  it('compares text as MySQL did: every string column has the case- and accent-blind collation ci', async () => {
    const off = await rows<any>(
      conn,
      `SELECT table_name || '.' || column_name AS c FROM information_schema.columns
        WHERE table_schema = 'public' AND data_type IN ('character varying', 'character', 'text') AND collation_name IS DISTINCT FROM 'ci'`,
    );
    expect(off.map((r) => r.c)).toEqual([]);
  });

  it("has none of V1's study and import tables (doc 18, migrate-294)", async () => {
    const tables = await rows<any>(conn, `SELECT table_name AS name FROM information_schema.tables WHERE table_schema = 'public'`);
    expect(tables.map((t) => t.name).filter((n) => RETIRED_TABLES.includes(n))).toEqual([]);
  });

  it('has no table without a primary key', async () => {
    const missing = await rows<any>(
      conn,
      `SELECT t.table_name AS name FROM information_schema.tables t
         LEFT JOIN information_schema.table_constraints c
           ON c.table_schema = t.table_schema AND c.table_name = t.table_name AND c.constraint_type = 'PRIMARY KEY'
        WHERE t.table_schema = 'public' AND t.table_type = 'BASE TABLE' AND c.constraint_name IS NULL`,
    );
    expect(missing.map((m) => m.name)).toEqual([]);
  });

  it('has the unique keys and the lookup indexes the code relies on', async () => {
    const idx = await rows<any>(
      conn,
      `SELECT t.relname AS t, i.relname AS i, ix.indisunique AS uniq, ix.indisprimary AS prim,
              array_to_string(array(SELECT a.attname FROM unnest(ix.indkey) WITH ORDINALITY k(n, o)
                                     JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = k.n ORDER BY k.o), ',') AS cols
         FROM pg_index ix JOIN pg_class i ON i.oid = ix.indexrelid JOIN pg_class t ON t.oid = ix.indrelid
         JOIN pg_namespace n ON n.oid = t.relnamespace WHERE n.nspname = 'public'`,
    );
    const find = (table: string, name: string) =>
      idx.find((r) => r.t === table && (name === 'PRIMARY' ? r.prim === 1 : r.i === `${table}__${name}`));
    for (const [table, name, cols] of EXPECTED_UNIQUE) {
      const r = find(table, name);
      expect(r, `${table}.${name}`).toBeDefined();
      expect(r.uniq, `${table}.${name} is unique`).toBe(1);
      expect(r.cols, `${table}.${name} columns`).toBe(cols.join(','));
    }
    for (const [table, name, cols] of EXPECTED_INDEXES) {
      const r = find(table, name);
      expect(r, `${table}.${name}`).toBeDefined();
      expect(r.cols, `${table}.${name} columns`).toBe(cols.join(','));
    }
  });

  it('has the foreign keys and delete rules the app depends on', async () => {
    const fks = await rows<any>(
      conn,
      `SELECT rel.relname AS t, a.attname AS c, ref.relname AS r, cardinality(con.conkey) AS cols,
              CASE con.confdeltype WHEN 'c' THEN 'CASCADE' WHEN 'n' THEN 'SET NULL' WHEN 'r' THEN 'RESTRICT' WHEN 'a' THEN 'NO ACTION' ELSE 'SET DEFAULT' END AS rule
         FROM pg_constraint con JOIN pg_class rel ON rel.oid = con.conrelid JOIN pg_class ref ON ref.oid = con.confrelid
         JOIN pg_namespace n ON n.oid = rel.relnamespace
         JOIN pg_attribute a ON a.attrelid = rel.oid AND a.attnum = ANY (con.conkey)
        WHERE n.nspname = 'public' AND con.contype = 'f'`,
    );
    const found = fks.map((f) => `${f.t}.${f.c} -> ${f.r} ON DELETE ${f.rule}`);
    for (const [t, c, r, rule] of EXPECTED_FKS) {
      expect(found).toContain(`${t}.${c} -> ${r} ON DELETE ${rule}`);
    }
    // One single-column key per column: a leftover cascading key next to the
    // SET NULL one would still delete results. (A composite key, such as the
    // ledger's (account_id, org_id), shares its columns by design.)
    const perColumn = new Map<string, number>();
    for (const f of fks.filter((k) => Number(k.cols) === 1)) perColumn.set(`${f.t}.${f.c}`, (perColumn.get(`${f.t}.${f.c}`) ?? 0) + 1);
    expect([...perColumn].filter(([, n]) => n > 1)).toEqual([]);
  });

  it('has the account profile columns the profile and OAuth routes use (AUTH-7, migrate-031)', async () => {
    for (const name of ['full_name', 'company', 'role', 'use_case', 'country', 'onboarded_at']) {
      const c = await column('account', name);
      expect(c, `account.${name}`).toBeDefined();
      expect(c!.is_nullable, `account.${name}`).toBe('YES');
    }
  });

  it('has the columns later migrations added (spot checks across 009-042)', async () => {
    const expected: [string, string, string][] = [
      ['driver_impact_factors', 'factor_basis', 'character varying'], // 009 (an enum in MySQL)
      ['substances', 'is_custom', 'smallint'], // 020 (tinyint(1) in MySQL)
      ['substances', 'variant_of', 'integer'], // 022
    ];
    for (const [t, c, type] of expected) {
      expect((await column(t, c))?.data_type, `${t}.${c}`).toBe(type);
    }
  });

  it("keeps MySQL's ON UPDATE CURRENT_TIMESTAMP: an updated_at trigger on every table that has one; the only other triggers and functions are tenancy's and the ledger's", async () => {
    const withColumn = await rows<any>(conn, `SELECT table_name AS t FROM information_schema.columns WHERE table_schema = 'public' AND column_name = 'updated_at' ORDER BY 1`);
    const triggers = await rows<any>(
      conn,
      `SELECT c.relname AS t, p.proname AS fn FROM pg_trigger tg JOIN pg_class c ON c.oid = tg.tgrelid JOIN pg_proc p ON p.oid = tg.tgfoid WHERE NOT tg.tgisinternal ORDER BY 1, 2`,
    );
    expect(triggers.filter((r) => r.fn === 'set_updated_at').map((r) => r.t)).toEqual(withColumn.map((r) => r.t));
    // migrate-200 (tenancy): a new account's organisation (the project and member triggers left with V1, migrate-294).
    // migrate-202 (the ledger): periods never overlap; posting, the closed-period
    // log, append-only entries and lines, and the balance at commit.
    // migrate-204 (payables and the bank): credits within what is open, bills and
    // invoices changed only by a void, allocations and bank matches within their sums.
    // migrate-209 (stock): a move's own facts are never edited and a move is never deleted.
    // migrate-210 (assets): an asset's usage spans never overlap.
    // migrate-213 (carbon): two factors for one activity, region and unit are never in force on one day.
    // migrate-214 (initiatives): a budget revision is never edited, and an approved one never deleted.
    // migrate-215 (forecast): an approved operating budget revision and its lines never change.
    // migrate-233 (product model): one price per item and unit and one recipe version per item in force on a
    // day; a product run never changes; a stock move names only a stocked item.
    // migrate-249 (places): a facility gets its site place; a place's parent is filled in and never makes a loop.
    // migrate-280 (the plant map): an agent's proposal is decided once.
    // migrate-289 (the security log): never edited; a row goes with its accounts, or after a year.
    expect(triggers.filter((r) => r.fn !== 'set_updated_at').map((r) => `${r.t}: ${r.fn}`)).toEqual([
      'account: lcapix_account_org',
      'agent_proposals: lcapix_proposal_decided_once',
      'asset_usage: lcapix_usage_window',
      'bank_matches: lcapix_bank_match_event',
      'bank_matches: lcapix_match_check',
      'bills: lcapix_bill_entry_kept',
      'bills: lcapix_credit_applies',
      'bills: lcapix_void_event',
      'bills: lcapix_void_only',
      'books_events: lcapix_books_event_append_only',
      'center_capacity: lcapix_capacity_window',
      'cost_centers: lcapix_place_parent',
      'facilities: lcapix_facility_event',
      'facilities: lcapix_site_place',
      'fiscal_periods: lcapix_period_close_rules',
      'fiscal_periods: lcapix_period_event',
      'fiscal_periods: lcapix_period_no_overlap',
      'ghg_factors: lcapix_factor_window',
      'gl_accounts: lcapix_account_event',
      'initiative_budgets: lcapix_budget_revision',
      'invoices: lcapix_credit_note_applies',
      'invoices: lcapix_void_event',
      'invoices: lcapix_void_only',
      'item_prices: lcapix_price_window',
      'journal_entries: lcapix_entry_append_only',
      'journal_entries: lcapix_entry_balanced',
      'journal_entries: lcapix_entry_event',
      'journal_entries: lcapix_entry_log_override',
      'journal_entries: lcapix_entry_post',
      'journal_lines: lcapix_closing_complete',
      'journal_lines: lcapix_entry_balanced',
      'journal_lines: lcapix_line_append_only',
      'opening_balances: lcapix_opening_frozen',
      'opening_lines: lcapix_opening_frozen',
      'operating_budget_lines: lcapix_operating_budget_frozen',
      'operating_budgets: lcapix_operating_budget_frozen',
      'org_settings: lcapix_settings_event',
      'org_settings: lcapix_settings_lock',
      'payment_allocations: lcapix_allocation_check',
      'product_runs: lcapix_run_frozen',
      'rate_card_versions: lcapix_rate_window',
      'recipes: lcapix_recipe_window',
      'security_events: lcapix_security_event_append_only',
      'stock_moves: lcapix_move_stocked',
      'stock_moves: lcapix_stock_move_guard',
      'tax_codes: lcapix_tax_window',
      'year_closes: lcapix_year_close_append_only',
      'year_closes: lcapix_year_close_event',
    ]);
    const fns = await rows<any>(conn, `SELECT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' ORDER BY 1`);
    expect(fns.map((f) => f.proname)).toEqual([
      'lcapix_account_event',
      'lcapix_account_org',
      'lcapix_allocation_check',
      'lcapix_backfill_sites',
      'lcapix_bank_match_event',
      'lcapix_bill_entry_kept',
      'lcapix_bill_open',
      'lcapix_books_event',
      'lcapix_books_event_append_only',
      'lcapix_books_user',
      'lcapix_budget_revision',
      'lcapix_capacity_window',
      'lcapix_check_balanced',
      'lcapix_closing_complete',
      'lcapix_credit_applies',
      'lcapix_credit_note_applies',
      'lcapix_entry_append_only',
      'lcapix_entry_balanced',
      'lcapix_entry_event',
      'lcapix_entry_log_override',
      'lcapix_entry_post',
      'lcapix_facility_event',
      'lcapix_factor_window',
      'lcapix_invoice_open',
      'lcapix_line_append_only',
      'lcapix_match_check',
      'lcapix_move_stocked',
      'lcapix_opening_frozen',
      'lcapix_operating_budget_frozen',
      'lcapix_org_name',
      'lcapix_own_org',
      'lcapix_period_close_rules',
      'lcapix_period_event',
      'lcapix_period_no_overlap',
      'lcapix_place_parent',
      'lcapix_price_window',
      'lcapix_proposal_decided_once',
      'lcapix_rate_window',
      'lcapix_recipe_window',
      'lcapix_run_frozen',
      'lcapix_security_event_append_only',
      'lcapix_settings_event',
      'lcapix_settings_lock',
      'lcapix_site_place',
      'lcapix_stock_move_guard',
      'lcapix_tax_window',
      'lcapix_usage_window',
      'lcapix_void_event',
      'lcapix_void_only',
      'lcapix_year_close_append_only',
      'lcapix_year_close_event',
      'set_updated_at',
    ]);
  });

  it('categorises only an income or expense account, from a fixed list (Phase 10b, migrate-219)', async () => {
    const c = await column('gl_accounts', 'cost_category');
    expect(c?.data_type).toBe('character varying');
    expect(c?.is_nullable).toBe('YES');
    expect(c?.collation_name).toBe('ci');
    const [con] = await rows<any>(
      conn,
      `SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint
        WHERE conname = 'gl_accounts__cost_category' AND conrelid = 'public.gl_accounts'::regclass`,
    );
    expect(con.def).toContain('income');
    expect(con.def).toContain('expense');
    for (const id of ['materials', 'electricity', 'fuels', 'depreciation', 'income_tax', 'production_labour']) {
      expect(con.def).toContain(`'${id}'`);
    }
  });
});
