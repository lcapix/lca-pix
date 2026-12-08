"""Build migrate-283 (doc 14, R1): the USLCI impact catalogue, eGRID subregion electricity, and the tables a company's
factors keep their impact categories and suggestions in.

Sources (CC0, downloaded 2026-12-08, listed in corpus/SOURCES.md):
  - FLCAC "Commons Merged" 1.2026-11.0, JSON-LD (USLCI, the US Electricity Baseline and Woody biomass, linked by their
    authors' default providers, with the IPCC GWP method), commit c9c8cafcbb7a0e145ffb5913e3c572769290ee9a.
  - FLCAC TRACI 1.2026-10.0, JSON-LD (TRACI 2.1 on the Federal Elementary Flow List), commit 46d17f04948dcfb9722d730e928d441248fe60c2.
  - EPA eGRID2023 data file rev 2, sheet PLNT23, through scripts/factor-import/data/egrid2023-subregion-ba.json
    (scripts/data/egrid-subregion-ba.mjs).

What it computes (uslci_lcia.py, openLCA's method without openLCA): cradle-to-gate results per 1 reference unit of
every dataset, for carbon at IPCC AR6 100-year (the site's own factors use AR6) and for every TRACI 2.1 category.

What goes in the catalogue: each process's own reference product (a co-product column under allocation is left out),
from USLCI and Woody biomass, and the Electricity Baseline's "at grid; consumption mix" per balancing authority and FERC
region. Left out, and counted: the "Bridge" processes (links to USEEIO that carry no data in this build), "Dummy"
processes, and datasets whose every result is zero. Each kept dataset says how many product inputs anywhere in its
supply chain have no dataset and are cut off.

eGRID subregions: each subregion's nine non-carbon TRACI 2.1 categories are its balancing authorities' grid mixes
weighted by the 2023 net generation of the subregion's plants in each (eGRID2023 PLNT23); carbon stays eGRID's own
output rate with AR6 GWPs (lib/carbon/factors.ts), as the site's bills use. Both are "at grid": no line losses.

Usage (python -I: the packages are downloaded data, read from their zips, never unpacked):
  python3 -I scripts/factor-import/build_uslci_factors.py \\
      ~/lca/corpus/flcac-commons-merged-1.2026-11.0/commons_merged_1.2026-11.0_json_ld.zip \\
      ~/lca/corpus/flcac-traci-2.1/TRACI_1.2026-10.0_json_ld.zip \\
      > db/pg/migrations/migrate-283-lci-catalogue.sql
"""
from __future__ import annotations

import json
import os
import re
import sys
from collections import Counter

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import uslci_lcia as L  # noqa: E402

RELEASE = 'FLCAC Commons Merged 1.2026-11.0'
TRACI_RELEASE = 'FLCAC TRACI 1.2026-10.0'
BROWSE = 'https://www.lcacommons.gov/lca-collaboration/ws/public/browse/Federal_LCA_Commons/commons_merged/PROCESS/'
MJ_PER_KWH = 3.6

# (method, code, the package's category name, unit as the app prints it)
CATEGORIES = [
    ('IPCC AR6', 'gwp', 'AR6-100', 'kg CO2e'),
    ('TRACI 2.1', 'gwp', 'Global warming', 'kg CO2e'),
    ('TRACI 2.1', 'odp', 'Ozone depletion', 'kg CFC-11 eq'),
    ('TRACI 2.1', 'acid', 'Acidification', 'kg SO2 eq'),
    ('TRACI 2.1', 'eutro', 'Eutrophication', 'kg N eq'),
    ('TRACI 2.1', 'smog', 'Smog formation', 'kg O3 eq'),
    ('TRACI 2.1', 'pm', 'Human health - particulate matter', 'kg PM2.5 eq'),
    ('TRACI 2.1', 'hh_cancer', 'Human health - cancer', 'CTUh'),
    ('TRACI 2.1', 'hh_noncancer', 'Human health - non-cancer', 'CTUh'),
    ('TRACI 2.1', 'ecotox', 'Freshwater ecotoxicity', 'CTUe'),
]
PACKAGE_METHOD = {'IPCC AR6': 'IPCC', 'TRACI 2.1': 'TRACI 2.1'}

# Data-quality notes found by reading a dataset's own exchanges (the R1 answer set). Each states what was seen; what it
# may mean is said as unverified.
NOTES: list[tuple[str, str]] = [
    (r'^Containerboard; at mill$',
     'The mill lists 1.585 kg of fossil CO2 per kg of board in two exchanges with no description (1.248 and 0.337 kg per '
     '1.105 kg). A kraft mill burns mostly its own wood residue, whose CO2 is biogenic, so this carbon may be overstated: '
     'not checked against the source report.'),
    (r'^Corrugated product; average production; at mill$',
     'Most of its carbon is the containerboard mill\'s own CO2 (see "Containerboard; at mill"), which may be biogenic '
     'CO2 listed as fossil: not checked against the source report.'),
]


def tox_note(nuc: np.ndarray, total: np.ndarray) -> str | None:
    """Said when NETL's nuclear fuel supply gives most of a toxicity category (cancer, non-cancer, ecotoxicity order)."""
    share = [n / t if abs(t) > 0 else 0.0 for n, t in zip(nuc, total)]
    if max(share) < 0.5:
        return None
    return ('Toxicity is mostly one dataset: NETL\'s nuclear fuel supply (Skone 2012) lists uranium mill tailings\' metals '
            f'as emissions to ground, giving {100 * share[0]:.0f}% of cancer, {100 * share[1]:.0f}% of non-cancer and '
            f'{100 * share[2]:.0f}% of ecotoxicity here. Read those three as indicative.')


def join_notes(*notes: str | None) -> str | None:
    kept = [n for n in notes if n]
    return ' '.join(kept) if kept else None


def sql_str(s: str | None, n: int) -> str:
    if s is None:
        return 'NULL'
    s = s.strip()[:n]
    return "'" + s.replace("'", "''") + "'"


def num(v: float) -> str:
    return format(float(v), '.9g')


def main(merged_zip: str, traci_zip: str) -> None:
    pk = L.load(merged_zip, [traci_zip])
    s = L.Solver(pk)
    rows_meta = []
    H = []
    for method, code, cat, unit in CATEGORIES:
        C = L.characterisation(pk, PACKAGE_METHOD[method], [cat])
        H.append(s.all_columns(C @ pk.B)[0])
        rows_meta.append((method, code, unit))
    H = np.vstack(H)                       # categories x columns
    cut = s.all_columns(pk.U)              # cut-off flows x columns
    ncut = (np.abs(cut) > 1e-12).sum(axis=0)
    # The share of each toxicity category that comes from NETL's nuclear fuel supply dataset, which lists the metals of
    # uranium mill tailings as emissions to ground (per MWh of fuel: 2.44 kg lead, 1.86 kg vanadium, 0.34 kg arsenic).
    TOX = [i for i, (_m, code, _u) in enumerate(rows_meta) if code in ('hh_cancer', 'hh_noncancer', 'ecotox')]
    nuc = next(i for i, col in enumerate(pk.columns) if col.name.startswith('nuclear fuel extraction, processing, and transport'))
    e = np.zeros(pk.A.shape[0]); e[nuc] = 1.0
    runs_of_nuc = s.lu.solve(e)            # (A^-1)[nuc, c] for every column c
    nuc_own = np.array([(L.characterisation(pk, 'TRACI 2.1', [CATEGORIES[i][2]]) @ pk.B[:, nuc]).toarray()[0, 0] for i in TOX])
    nuc_part = np.outer(nuc_own, runs_of_nuc)   # TOX x columns

    left = Counter()
    keep: list[int] = []
    for c, col in enumerate(pk.columns):
        if col.package == 'US_electricity_baseline':
            if not re.match(r'^Electricity; at grid; consumption mix - ', col.name):
                left['Electricity Baseline datasets other than the grid consumption mixes'] += 1
                continue
        elif col.package not in ('USLCI_Database_Public', 'Woody_biomass'):
            left[f'package {col.package}'] += 1
            continue
        if not col.is_ref:
            left['co-product columns (each process keeps its own reference product)'] += 1
            continue
        if col.name.startswith('Bridge') or col.category.startswith('Bridge'):
            left['Bridge processes (no data in this build)'] += 1
            continue
        if col.name.lower().startswith('dummy'):
            left['Dummy processes'] += 1
            continue
        if np.all(np.abs(H[:, c]) < 1e-12):
            left['every result zero'] += 1
            continue
        keep.append(c)

    # eGRID subregions: weighted balancing-authority grid mixes.
    here = os.path.dirname(os.path.abspath(__file__))
    eg = json.load(open(os.path.join(here, 'data', 'egrid2023-subregion-ba.json')))
    ba_col = {}
    for c, col in enumerate(pk.columns):
        m = re.match(r'^Electricity; at grid; consumption mix - .* - BA$', col.name)
        if m and col.is_ref and col.location_code:
            ba_col[col.location_code] = c
    derived = []
    for sub, bas in eg['subregions'].items():
        total = sum(b['mwh'] for b in bas)
        matched = [b for b in bas if b['code'] in ba_col]
        mwh = sum(b['mwh'] for b in matched)
        if not matched:
            print(f'-- {sub}: no balancing authority with a grid mix', file=sys.stderr)
            continue
        w = {b['code']: b['mwh'] / mwh for b in matched}
        v = sum(H[:, ba_col[k]] * share for k, share in w.items()) * MJ_PER_KWH
        vn = sum(nuc_part[:, ba_col[k]] * share for k, share in w.items()) * MJ_PER_KWH
        mix = ', '.join(f"{b['code']} {100 * b['mwh'] / mwh:.1f}%" for b in matched[:6]) + (' and others' if len(matched) > 6 else '')
        unmatched = [b['code'] for b in bas if b['code'] not in ba_col]
        note = (f"Weighted by the 2023 net generation of the subregion's plants in each balancing authority (eGRID2023 "
                f"PLNT23): {mix}. Covers {100 * mwh / total:.1f}% of the subregion's generation"
                + (f"; {', '.join(unmatched[:5])} have no grid mix in the baseline and are left out" if unmatched else '')
                + '. Carbon is not here: it is eGRID2023\'s own output rate with AR6 GWPs, as the site\'s bills use. '
                'These categories include the fuels\' supply chains; eGRID\'s carbon is the plants\' own stacks.')
        note = join_notes(note, tox_note(vn, v[TOX]))
        derived.append((sub, v, note, w))

    out = sys.stdout
    w_ = out.write
    w_(f"""-- migrate-283: the LCI impact catalogue and per-category factors (doc 14, R1; tables named in doc 14 before building).
--
-- Generated by scripts/factor-import/build_uslci_factors.py from {RELEASE} and {TRACI_RELEASE} (both CC0, Federal
-- LCA Commons) and EPA eGRID2023 rev 2: do not edit by hand. Results are cradle-to-gate per 1 reference unit of each
-- dataset, computed as openLCA does (scripts/factor-import/uslci_lcia.py): carbon at IPCC AR6 100-year, and every
-- TRACI 2.1 category. A screening LCA's factors, not an EPD's.
--
--   lci_datasets            the catalogue: one row per dataset (a USLCI process's own product, a balancing authority's
--                           grid mix, or an eGRID subregion's weighted mix), with its data period, place, package and notes
--   lci_dataset_impacts     its result per method and category
--   factor_impacts          a company's factor's value per impact category (the carbon stays ghg_factors.co2e_kg),
--                           each with where it comes from when that is not the factor's own source
--   ghg_factors.lci_dataset_id   the catalogue dataset a company's factor was taken from
--   item_factor_suggestions a dataset proposed for an item from its name or its spec sheet, held until a person uses it
--                           or says "not this" (never from price: D2)
--
-- Left out of the catalogue: {'; '.join(f'{v} {k}' for k, v in sorted(left.items()))}.

CREATE TABLE lci_datasets (
  dataset_id character varying(48) COLLATE ci PRIMARY KEY,
  name character varying(255) COLLATE ci NOT NULL,
  product character varying(255) COLLATE ci NOT NULL,
  -- Results are per 1 of this unit.
  unit character varying(12) COLLATE ci NOT NULL,
  location character varying(120) COLLATE ci,
  location_code character varying(20) COLLATE ci,
  -- The years the data describe, as the dataset states them (null: not stated).
  data_from smallint,
  data_to smallint,
  data_year smallint,
  process_type character varying(14) COLLATE ci NOT NULL CHECK (process_type IN ('UNIT_PROCESS', 'LCI_RESULT', 'DERIVED')),
  package character varying(40) COLLATE ci NOT NULL,
  category character varying(255) COLLATE ci,
  release character varying(80) COLLATE ci NOT NULL,
  source_url character varying(500) COLLATE ci,
  -- Product inputs anywhere in its supply chain with no dataset, left out of its results (cut off).
  cutoff_inputs integer NOT NULL CHECK (cutoff_inputs >= 0),
  note character varying(1000) COLLATE ci
);

CREATE TABLE lci_dataset_impacts (
  dataset_id character varying(48) COLLATE ci NOT NULL REFERENCES lci_datasets(dataset_id) ON DELETE CASCADE,
  method character varying(20) COLLATE ci NOT NULL CHECK (method IN ('IPCC AR6', 'TRACI 2.1')),
  category character varying(16) COLLATE ci NOT NULL,
  unit character varying(16) COLLATE ci NOT NULL,
  value double precision NOT NULL,
  PRIMARY KEY (dataset_id, method, category)
);

ALTER TABLE ghg_factors ADD COLUMN lci_dataset_id character varying(48) COLLATE ci REFERENCES lci_datasets(dataset_id);

CREATE TABLE factor_impacts (
  org_id integer NOT NULL REFERENCES organizations(org_id) ON DELETE CASCADE,
  factor_id integer NOT NULL,
  method character varying(20) COLLATE ci NOT NULL CHECK (method IN ('IPCC AR6', 'TRACI 2.1', 'EPD')),
  category character varying(16) COLLATE ci NOT NULL,
  unit character varying(16) COLLATE ci NOT NULL,
  -- Exact as given (a toxicity value can be 1e-13 per unit: a fixed scale would round it).
  value numeric NOT NULL,
  -- Where this category's value comes from, when not the factor's own source (an EPD that does not report a category
  -- keeps the catalogue's value, and says so here).
  source character varying(255) COLLATE ci,
  PRIMARY KEY (factor_id, method, category),
  FOREIGN KEY (factor_id, org_id) REFERENCES ghg_factors(factor_id, org_id) ON DELETE CASCADE
);
CREATE INDEX factor_impacts__org ON factor_impacts (org_id, factor_id);

CREATE TABLE item_factor_suggestions (
  suggestion_id integer GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  org_id integer NOT NULL REFERENCES organizations(org_id) ON DELETE CASCADE,
  item_id integer NOT NULL,
  dataset_id character varying(48) COLLATE ci NOT NULL REFERENCES lci_datasets(dataset_id),
  -- What the match read: the item's own name, or its spec sheet's stated material (never a price).
  matched_on character varying(12) COLLATE ci NOT NULL CHECK (matched_on IN ('name', 'spec_sheet')),
  matched_text character varying(255) COLLATE ci NOT NULL CHECK (btrim(matched_text) <> ''),
  why character varying(500) COLLATE ci NOT NULL CHECK (btrim(why) <> ''),
  -- Read from a mix of materials at its first-named one: used, its factor is a stand-in (rule proxy), never a direct one.
  stand_in boolean NOT NULL DEFAULT false,
  status character varying(8) COLLATE ci NOT NULL DEFAULT 'held' CHECK (status IN ('held', 'used', 'declined')),
  decided_by integer REFERENCES account(id) ON DELETE SET NULL,
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, item_id, dataset_id),
  CHECK ((status = 'held') = (decided_at IS NULL)),
  FOREIGN KEY (item_id, org_id) REFERENCES stock_items(item_id, org_id) ON DELETE CASCADE
);
CREATE INDEX item_factor_suggestions__item ON item_factor_suggestions (org_id, item_id);

ALTER TABLE factor_impacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE factor_impacts FORCE ROW LEVEL SECURITY;
ALTER TABLE item_factor_suggestions ENABLE ROW LEVEL SECURITY;
ALTER TABLE item_factor_suggestions FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON factor_impacts
  USING (org_id = NULLIF(current_setting('app.org_id', true), '')::integer)
  WITH CHECK (org_id = NULLIF(current_setting('app.org_id', true), '')::integer);
CREATE POLICY org_isolation ON item_factor_suggestions
  USING (org_id = NULLIF(current_setting('app.org_id', true), '')::integer)
  WITH CHECK (org_id = NULLIF(current_setting('app.org_id', true), '')::integer);

COMMENT ON TABLE lci_datasets IS 'The LCI catalogue (doc 14, R1): USLCI and grid datasets with their data period, place and notes. Reference data, the same for every company; generated by scripts/factor-import/build_uslci_factors.py.';
COMMENT ON TABLE lci_dataset_impacts IS 'Each catalogue dataset''s cradle-to-gate result per 1 unit: carbon at IPCC AR6 100-year and every TRACI 2.1 category.';
COMMENT ON TABLE factor_impacts IS 'A company factor''s value per impact category (R1); the carbon figure stays ghg_factors.co2e_kg.';
COMMENT ON TABLE item_factor_suggestions IS 'A catalogue dataset proposed for an item from its name or spec sheet, held until a person uses it or declines it (R1).';

""")
    # The catalogue.
    n_ds = 0
    batch: list[str] = []
    imp: list[str] = []

    def flush():
        nonlocal batch, imp
        if batch:
            w_('INSERT INTO lci_datasets (dataset_id, name, product, unit, location, location_code, data_from, data_to, data_year, process_type, package, category, release, source_url, cutoff_inputs, note) VALUES\n  ' + ',\n  '.join(batch) + ';\n')
        if imp:
            w_('INSERT INTO lci_dataset_impacts (dataset_id, method, category, unit, value) VALUES\n  ' + ',\n  '.join(imp) + ';\n')
        batch, imp = [], []

    for c in keep:
        col = pk.columns[c]
        note = join_notes(next((t for rx, t in NOTES if re.search(rx, col.name)), None), tox_note(nuc_part[:, c], H[TOX, c]))
        f, t = col.period
        batch.append('(' + ', '.join([
            sql_str(col.process, 48), sql_str(col.name, 255), sql_str(col.product_name or col.name, 255), sql_str(col.unit or '?', 12),
            sql_str(col.location or None, 120), sql_str(col.location_code or None, 20),
            str(f) if f else 'NULL', str(t) if t else 'NULL', str(col.year) if col.year else 'NULL',
            sql_str(col.ptype if col.ptype in ('UNIT_PROCESS', 'LCI_RESULT') else 'UNIT_PROCESS', 14), sql_str(col.package, 40),
            sql_str(col.category or None, 255), sql_str(RELEASE, 80), sql_str(BROWSE + col.process, 500), str(int(ncut[c])),
            sql_str(note, 1000),
        ]) + ')')
        for i, (method, code, unit) in enumerate(rows_meta):
            imp.append(f"({sql_str(col.process, 48)}, '{method}', '{code}', {sql_str(unit, 16)}, {num(H[i, c])})")
        n_ds += 1
        if len(batch) >= 200:
            flush()
    flush()

    for sub, v, note, _w in derived:
        did = f'egrid2023:{sub}'
        batch.append('(' + ', '.join([
            sql_str(did, 48), sql_str(f'Electricity; at grid; eGRID subregion {sub}', 255), sql_str('Electricity', 255), "'kWh'",
            sql_str(sub, 120), sql_str(sub, 20), '2023', '2023', '2023', "'DERIVED'", "'eGRID2023 x US_electricity_baseline'",
            "'Utilities/Electricity'", sql_str(f'{RELEASE}; EPA eGRID2023 rev 2', 80), sql_str('https://www.epa.gov/egrid/download-data', 500), '0',
            sql_str(note, 1000),
        ]) + ')')
        for i, (method, code, unit) in enumerate(rows_meta):
            if method == 'IPCC AR6':
                continue
            imp.append(f"({sql_str(did, 48)}, '{method}', '{code}', {sql_str(unit, 16)}, {num(v[i])})")
    flush()

    w_("""
-- The catalogue is reference data: the app reads it and never writes it.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'lcapix_app') THEN
    REVOKE INSERT, UPDATE, DELETE ON lci_datasets, lci_dataset_impacts FROM lcapix_app;
  END IF;
END $$;
""")
    print(f'-- {n_ds} datasets, {len(derived)} eGRID subregions; left out: {dict(left)}', file=sys.stderr)
    write_picked(pk, H, rows_meta, keep, ncut, nuc_part, derived)


def write_picked(pk, H, rows_meta, keep, ncut, nuc_part, derived) -> None:
    """lib/factors/uslci-picked.ts: the datasets the app names in code, and every eGRID subregion's categories."""
    here = os.path.dirname(os.path.abspath(__file__))
    picks = json.load(open(os.path.join(here, 'data', 'material-picks.json')))['picks']
    by_id = {pk.columns[c].process: c for c in keep}
    unit_app = {'kg': 'kg', 'm3': 'm3', 'MJ': 'MJ', 'Item(s)': 'piece', 'm2': 'm2', 'm': 'm', 't*km': 't*km', 'kWh': 'kWh'}
    traci = [(i, code) for i, (m, code, _u) in enumerate(rows_meta) if m == 'TRACI 2.1' and code != 'gwp']
    ar6 = next(i for i, (m, _c, _u) in enumerate(rows_meta) if m == 'IPCC AR6')
    lines = [
        '// Generated by scripts/factor-import/build_uslci_factors.py (doc 14, R1) from the same computation as migrate-283:',
        f'// {RELEASE} and {TRACI_RELEASE} (CC0), carbon at IPCC AR6 100-year, every other category TRACI 2.1, per 1 unit.',
        '// Do not edit by hand: change scripts/factor-import/data/material-picks.json and run the build again.',
        "import type { ImpactCode } from '@/lib/model/impacts'",
        '',
        'export interface PickedDataset {',
        '  id: string', '  name: string', '  unit: string', '  location: string', '  locationCode: string', '  year: number | null',
        '  dataFrom: number | null', '  dataTo: number | null', '  type: string', '  url: string', '  carbon: string',
        '  impacts: Record<ImpactCode, string>', '  cutoffInputs: number', '  note: string | null',
        '}',
        '',
        'export const PICKED = {',
    ]
    for key, did in picks.items():
        c = by_id.get(did)
        if c is None:
            raise SystemExit(f'material-picks.json: {key} ({did}) is not in the catalogue')
        col = pk.columns[c]
        note = join_notes(next((t for rx, t in NOTES if re.search(rx, col.name)), None), tox_note(nuc_part[:, c], H[[i for i, (_m, code, _u) in enumerate(rows_meta) if code in ('hh_cancer', 'hh_noncancer', 'ecotox')], c]))
        f, t = col.period
        imp = ', '.join(f"{code}: '{num(H[i, c])}'" for i, code in traci)
        lines.append(f"  {key}: {{ id: '{did}', name: {json.dumps(col.name)}, unit: '{unit_app.get(col.unit, col.unit)}', "
                     f"location: {json.dumps(col.location)}, locationCode: {json.dumps(col.location_code)}, year: {col.year or 'null'}, "
                     f"dataFrom: {f or 'null'}, dataTo: {t or 'null'}, type: '{col.ptype}', url: '{BROWSE + did}', carbon: '{num(H[ar6, c])}', "
                     f"impacts: {{ {imp} }}, cutoffInputs: {int(ncut[c])}, note: {json.dumps(note)} }},")
    lines.append('} satisfies Record<string, PickedDataset>')
    lines.append('export type PickKey = keyof typeof PICKED')
    lines.append('')
    lines.append('/** Each eGRID subregion\'s non-carbon TRACI 2.1 categories per kWh at grid (its carbon is eGRID\'s own rate). */')
    lines.append('export const EGRID_SUBREGION_IMPACTS: Record<string, { impacts: Record<ImpactCode, string>; note: string }> = {')
    for sub, v, note, _w in derived:
        imp = ', '.join(f"{code}: '{num(v[i])}'" for i, code in traci)
        lines.append(f"  {sub}: {{ impacts: {{ {imp} }}, note: {json.dumps(note)} }},")
    lines.append('}')
    dest = os.path.join(here, '..', '..', 'lib', 'factors', 'uslci-picked.ts')
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    open(dest, 'w').write('\n'.join(lines) + '\n')
    print(f'-- wrote {os.path.normpath(dest)}: {len(picks)} picks, {len(derived)} subregions', file=sys.stderr)


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2])
