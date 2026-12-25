"""Build migrate-297 (R8): more impact methods over the same USLCI inventories, and the list of emissions each has no
factor for.

Every method is worked from the inventories migrate-283 was built from, by the same solver (uslci_lcia.py), for the same
datasets and eGRID subregion mixes. TRACI 2.1 and carbon at IPCC AR6 are not touched: their rows stay as 283 wrote them.

Sources are listed with their sha256 and what each publisher allows in docs/testing/v2-sprint/T2.md. Kept outside the
repository; read from their zips, never unpacked.

  python3 -I scripts/factor-import/build_methods_297.py MERGED.zip TRACI_2_1.zip TRACI_2_2.zip RECIPE.zip EF31.xlsx [OUT_DIR]

Writes db/pg/migrations/migrate-297-impact-methods.sql, lib/factors/impact-methods.ts and lib/factors/method-gaps.json.
With OUT_DIR it also writes what the openLCA comparison needs (scripts/factor-import/olca): the EF and EN 15804 factors
as an openLCA package, and our own result for every dataset.
"""
from __future__ import annotations

import base64
import json
import os
import re
import sys
import zipfile

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import ef31  # noqa: E402
import uslci_lcia as L  # noqa: E402

ROOT = os.path.normpath(os.path.join(HERE, '..', '..'))
READ_ON = '2026-12-24'
MJ_PER_KWH = 3.6

EF_LABEL = {
    'gwp': 'Climate change', 'odp': 'Ozone depletion', 'hh_noncancer': 'Human toxicity, non-cancer', 'pm': 'Particulate matter',
    'ir': 'Ionising radiation', 'smog': 'Photochemical ozone formation', 'acid': 'Acidification', 'eutro_land': 'Eutrophication, land',
    'eutro_fresh': 'Eutrophication, freshwater', 'eutro_marine': 'Eutrophication, marine', 'ecotox': 'Ecotoxicity, freshwater', 'land': 'Land use',
    'water': 'Water use', 'fossil': 'Resource use, fossils', 'mineral': 'Resource use, minerals and metals',
}
# (code, label, unit as the app prints it, the package's category name)
TRACI22 = [
    ('gwp', 'Global warming', 'kg CO2e', 'Global warming'), ('odp', 'Ozone depletion', 'kg CFC-11 eq', 'Ozone depletion'),
    ('acid', 'Acidification', 'kg SO2 eq', 'Acidification'), ('eutro_fresh', 'Eutrophication, freshwater', 'kg P eq', 'Eutrophication (Freshwater)'),
    ('eutro_marine', 'Eutrophication, marine', 'kg N eq', 'Eutrophication (Marine)'), ('smog', 'Smog formation', 'kg O3 eq', 'Smog formation'),
    ('pm', 'Particulate matter', 'kg PM2.5 eq', 'Human health - particulate matter'), ('hh_cancer', 'Human toxicity, cancer', 'CTUh', 'Human health - cancer'),
    ('hh_noncancer', 'Human toxicity, non-cancer', 'CTUh', 'Human health - non-cancer'), ('ecotox', 'Ecotoxicity, freshwater', 'CTUe', 'Freshwater ecotoxicity'),
]
RECIPE = [
    ('gwp', 'Global warming', 'kg CO2e', 'Global Warming'), ('odp', 'Stratospheric ozone depletion', 'kg CFC-11 eq', 'Stratospheric ozone depletion'),
    ('ir', 'Ionizing radiation', 'kBq Co-60 eq', 'Ionizing radiation'), ('smog', 'Ozone formation, human health', 'kg NOx eq', 'Human damage ozone formation'),
    ('smog_eco', 'Ozone formation, ecosystems', 'kg NOx eq', 'Ecosystem damage ozone formation'), ('pm', 'Fine particulate matter', 'kg PM2.5 eq', 'Particulate matter formation'),
    ('acid', 'Terrestrial acidification', 'kg SO2 eq', 'Terrestrial acidification'), ('eutro_fresh', 'Eutrophication, freshwater', 'kg P eq', 'Freshwater eutrophication'),
    ('eutro_marine', 'Eutrophication, marine', 'kg N eq', 'Marine eutrophication'), ('ecotox_land', 'Ecotoxicity, land', 'kg 1,4-DCB eq', 'Terrestrial ecotoxicity'),
    ('ecotox', 'Ecotoxicity, freshwater', 'kg 1,4-DCB eq', 'Freshwater ecotoxicity'), ('ecotox_marine', 'Ecotoxicity, marine', 'kg 1,4-DCB eq', 'Marine ecotoxicity'),
    ('hh_cancer', 'Human toxicity, cancer', 'kg 1,4-DCB eq', 'Human carcinogenic toxicity'), ('hh_noncancer', 'Human toxicity, non-cancer', 'kg 1,4-DCB eq', 'Human noncarcinogenic toxicity'),
    ('land', 'Land occupation', 'm2a crop eq', 'Land occupation'), ('mineral', 'Mineral resource scarcity', 'kg Cu eq', 'Mineral resource scarcity'),
    ('fossil', 'Fossil resource scarcity', 'kg oil eq', 'Fossil resource scarcity'), ('water', 'Water consumption', 'm3', 'Water consumption'),
]
EF = [(code, EF_LABEL[code], unit, name) for name, code, unit in ef31.CATEGORIES]
_of = {c[0]: c for c in EF}
EN = [('gwp', 'Climate change, total', 'kg CO2e', 'EN total'), ('gwp_fossil', 'Climate change, fossil', 'kg CO2e', 'Climate change-Fossil'),
      ('gwp_biogenic', 'Climate change, biogenic', 'kg CO2e', 'EN biogenic'), ('gwp_luluc', 'Climate change, land use', 'kg CO2e', 'Climate change-Land use and land use change'),
      ] + [_of[k] for k in ('odp', 'acid', 'eutro_fresh', 'eutro_marine', 'eutro_land', 'smog', 'mineral', 'fossil', 'water', 'pm', 'ir', 'ecotox', 'hh_noncancer', 'land')]
AR6 = [('gwp', 'Climate change', 'kg CO2e', 'AR6-100')]
TRACI21 = [('odp', 'Ozone depletion', 'kg CFC-11 eq', 'Ozone depletion'), ('acid', 'Acidification', 'kg SO2 eq', 'Acidification'), ('eutro', 'Eutrophication', 'kg N eq', 'Eutrophication'),
           ('smog', 'Smog formation', 'kg O3 eq', 'Smog formation'), ('pm', 'Particulate matter', 'kg PM2.5 eq', 'Human health - particulate matter'),
           ('hh_cancer', 'Human toxicity, cancer', 'CTUh', 'Human health - cancer'), ('hh_noncancer', 'Human toxicity, non-cancer', 'CTUh', 'Human health - non-cancer'),
           ('ecotox', 'Ecotoxicity, freshwater', 'CTUe', 'Freshwater ecotoxicity')]

RIVM = 'National Institute for Public Health and the Environment (RIVM), ReCiPe 2016 v1.1, report 2016-0104, 2016'
# method: (package method name, categories, version, publisher, licence, acknowledgement, url, note)
METHODS = {
    'IPCC AR6': ('IPCC', AR6, 'Sixth Assessment Report, 100 years', 'IPCC, packaged by the Federal LCA Commons', 'In use since migration 283: published by a US agency with no restriction stated.', None,
                 'https://www.lcacommons.gov', None),
    'TRACI 2.1': ('TRACI 2.1', TRACI21, '2.1', 'US EPA, packaged by the Federal LCA Commons', 'Work of a US agency, no restriction stated.', None, 'https://www.epa.gov/chemical-research/tool-reduction-and-assessment-chemicals-and-other-environmental-impacts-traci', None),
    'TRACI 2.2': ('TRACI 2.2', TRACI22, '2.2', 'US EPA, packaged by the Federal LCA Commons', 'Work of a US agency, no restriction stated.', None, 'https://www.epa.gov/chemical-research/tool-reduction-and-assessment-chemicals-and-other-environmental-impacts-traci',
                  'Eutrophication is split into freshwater and marine, so it does not compare with TRACI 2.1.'),
    'ReCiPe 2016 (H)': ('ReCiPe 2016 - Midpoint/H', RECIPE, '2016 v1.1, midpoint, hierarchist', 'RIVM, packaged by the Federal LCA Commons',
                        'May be reproduced provided RIVM is acknowledged with the title and year of publication.', RIVM, 'https://www.rivm.nl/en/life-cycle-assessment-lca/recipe', None),
    'EF 3.1': ('EF 3.1', EF, '3.1', 'European Commission, Joint Research Centre', 'Each category states it can be used free of charge by anybody for LCA studies, passed on and converted to other formats, with its owner named.',
               'European Commission, Joint Research Centre, Environmental Footprint 3.1', 'https://eplca.jrc.ec.europa.eu/EnvironmentalFootprint.html',
               'Human toxicity, cancer is not offered: its files state no right to use them. The factors are paired with US emission names by us, by name, CAS number and where the emission goes.'),
    'EN 15804+A2': ('EN 15804+A2', EN, 'EF 3.1 factors', 'Worked by LCAPIX from the factors of the European Commission, Joint Research Centre', 'The EF 3.1 factors, on the terms above.',
                    'European Commission, Joint Research Centre, Environmental Footprint 3.1', 'https://eplca.jrc.ec.europa.eu/LCDN/EN15804.html',
                    'The EF 3.1 factors with biogenic CO2 counted -1 when taken up and +1 when released. It is not the JRC EN 15804 package. Many US datasets list the biogenic CO2 released and not the uptake, so the biogenic figure can read too high. Human toxicity, cancer is not offered.'),
}
# Said beside a category wherever it is shown. Ionising radiation: the US Electricity Baseline lists so much tritium
# (about 4e13 kBq in 1 kg of ABS) that it cannot be right; the figure is the data's own, so it is shown and marked.
WARN = {'ir': 'Not reliable: the US electricity data lists tritium in amounts that cannot be right.'}
NEW = ['TRACI 2.2', 'ReCiPe 2016 (H)', 'EF 3.1', 'EN 15804+A2']


def q(s: str | None) -> str:
    return 'NULL' if s is None else "'" + s.replace("'", "''") + "'"


def num(v: float) -> str:
    return format(float(v), '.9g')


def ef_methods(pk, merged_zip: str, xlsx: str):
    z = zipfile.ZipFile(merged_zip)
    fp = {d['@id']: d['name'] for d in L._read(z, 'flow_properties')}
    energy = {i for i, n in fp.items() if n in ('Net calorific value', 'Energy')}
    used = {f for f, _ in pk.envi}
    raw = {d['@id']: d for d in L._read(z, 'flows') if d['@id'] in used}
    props = {i: {x['flowProperty']['@id']: float(x.get('conversionFactor', 1)) for x in f.get('flowProperties', [])} for i, f in raw.items()}
    out, paired, why = ef31.EF(xlsx).pair(raw, pk.flow_units, props, energy)
    ef = {name: (unit, out[name]) for _c, _l, unit, name in EF}
    bio = dict(out['Climate change-Biogenic'])
    for fid, f in raw.items():
        n, cat = f['name'].strip().lower(), f.get('category') or ''
        if n == 'carbon dioxide, biogenic' and '/emission/air' in cat:
            bio[fid] = 1.0
        elif n in ('carbon dioxide', 'carbon dioxide, biogenic') and '/resource/air' in cat:
            bio[fid] = -1.0
    fossil, luluc = dict(out['Climate change-Fossil']), dict(out.get('Climate change-Land use and land use change', {}))
    for d in (fossil, luluc):                        # a flow counted as biogenic is in no other part
        for k in bio:
            d.pop(k, None)
    total = {k: bio.get(k, 0.0) + fossil.get(k, 0.0) + luluc.get(k, 0.0) for k in {*bio, *fossil, *luluc}}
    en = dict(ef)
    en.update({'EN total': ('', total), 'EN biogenic': ('', bio), 'Climate change-Fossil': ('', fossil), 'Climate change-Land use and land use change': ('', luluc)})
    pk.methods['EF 3.1'] = ef
    pk.methods['EN 15804+A2'] = en
    return paired, why


def reach(pk):
    """For each column, the emissions and resource uses anywhere in its supply chain (B rows), whatever their amount."""
    import scipy.sparse.csgraph as g
    G = pk.A.copy()
    G.data = np.ones_like(G.data)
    G = G.T.tocsr()
    B = pk.B.tocsc()
    B.eliminate_zeros()

    def of(c: int) -> np.ndarray:
        r = g.breadth_first_order(G, c, return_predecessors=False)
        bits = np.zeros(B.shape[0], dtype=bool)
        bits[B[:, r].nonzero()[0]] = True
        return bits
    return of


def main(merged, traci21, traci22, recipe, xlsx, out_dir=None):
    pk = L.load(merged, [traci21, traci22, recipe])
    s = L.Solver(pk)
    paired, why = ef_methods(pk, merged, xlsx)
    sql283 = open(os.path.join(ROOT, 'db/pg/migrations/migrate-283-lci-catalogue.sql')).read()
    kept = list(dict.fromkeys(re.findall(r"^  \('([0-9a-f-]{36})', 'IPCC AR6', 'gwp'", sql283, re.M)))
    ix = {c.process: i for i, c in enumerate(pk.columns) if c.is_ref}
    H = {}
    for m, (pm, cats, *_r) in METHODS.items():
        for code, _l, _u, name in cats:
            H[(m, code)] = s.all_columns(L.characterisation(pk, pm, [name]) @ pk.B)[0]
    eg = json.load(open(os.path.join(HERE, 'data', 'egrid2023-subregion-ba.json')))
    ba = {c.location_code: i for i, c in enumerate(pk.columns) if c.is_ref and c.location_code and re.match(r'^Electricity; at grid; consumption mix - .* - BA$', c.name)}
    subs = {}
    for sub, bas in eg['subregions'].items():
        got = [b for b in bas if b['code'] in ba]
        mwh = sum(b['mwh'] for b in got)
        if got:
            subs[f'egrid2023:{sub}'] = {ba[b['code']]: b['mwh'] / mwh for b in got}

    def values(did, m):
        if did in subs:
            return [sum(H[(m, c[0])][k] * w for k, w in subs[did].items()) * MJ_PER_KWH for c in METHODS[m][1]]
        return [H[(m, c[0])][ix[did]] for c in METHODS[m][1]]
    ids = kept + list(subs)

    # 1. The migration.
    w = open(os.path.join(ROOT, 'db/pg/migrations/migrate-297-impact-methods.sql'), 'w')
    w.write("""-- migrate-297: more impact methods over the same catalogue (R8).
--
-- Generated by scripts/factor-import/build_methods_297.py: do not edit by hand. Each method is worked from the USLCI
-- inventories migrate-283 was built from (FLCAC Commons Merged 1.2026-11.0), per 1 reference unit of each dataset.
-- The TRACI 2.1 and IPCC AR6 rows are not touched. A method is here only with its publisher's terms read and written down.
--
--   lcia_methods          one row per method: its version, publisher, terms, whom to acknowledge, and what to know of it
--   lci_dataset_impacts   its method must be one of those; the new methods' results per dataset and category

CREATE TABLE lcia_methods (
  method character varying(20) COLLATE ci PRIMARY KEY,
  version character varying(60) COLLATE ci NOT NULL,
  publisher character varying(160) COLLATE ci NOT NULL,
  -- The publisher's terms as read, and the day. No terms, no row: so no method without a stated right to use it.
  licence character varying(400) COLLATE ci NOT NULL CHECK (btrim(licence) <> ''),
  licence_read_on date,
  acknowledgement character varying(255) COLLATE ci,
  source_url character varying(255) COLLATE ci NOT NULL,
  note character varying(500) COLLATE ci
);
COMMENT ON TABLE lcia_methods IS 'The impact methods the catalogue holds results for (R8), each with its publisher and terms. Reference data, the same for every company.';

INSERT INTO lcia_methods (method, version, publisher, licence, licence_read_on, acknowledgement, source_url, note) VALUES
""")
    w.write(',\n'.join(f"  ({q(m)}, {q(v[2])}, {q(v[3])}, {q(v[4])}, {q(READ_ON) if m in NEW else 'NULL'}, {q(v[5])}, {q(v[6])}, {q(v[7])})" for m, v in METHODS.items()) + ';\n')
    w.write("""
DO $$
DECLARE cname text;
BEGIN
  SELECT conname INTO cname FROM pg_constraint
   WHERE conrelid = 'lci_dataset_impacts'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%method%';
  EXECUTE format('ALTER TABLE lci_dataset_impacts DROP CONSTRAINT %I', cname);
END
$$;
ALTER TABLE lci_dataset_impacts ADD CONSTRAINT lci_dataset_impacts_method_fkey FOREIGN KEY (method) REFERENCES lcia_methods(method);

""")
    for m in NEW:
        cats = METHODS[m][1]
        w.write(f"-- {m}: {len(ids)} datasets, {len(cats)} categories in this order.\nINSERT INTO lci_dataset_impacts (dataset_id, method, category, unit, value)\n"
                f"SELECT d.id, {q(m)}, c.category, c.unit, d.v[c.n]\n  FROM (VALUES\n")
        w.write(',\n'.join(f"  ('{d}', '{{{','.join(num(v) for v in values(d, m))}}}'::double precision[])" for d in ids))
        w.write(') AS d(id, v)\n CROSS JOIN (VALUES ' + ', '.join(f"({i + 1}, {q(c[0])}, {q(c[2])})" for i, c in enumerate(cats)) + ') AS c(n, category, unit);\n\n')
    w.write("""-- Reference data: the app reads it and never writes it.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'lcapix_app') THEN
    GRANT SELECT ON lcia_methods TO lcapix_app;
    REVOKE INSERT, UPDATE, DELETE ON lcia_methods FROM lcapix_app;
  END IF;
END $$;
""")
    w.close()

    # 2. What each method has no factor for, and which emissions each dataset's supply chain holds.
    names, where, at = [], [], {}
    MEDIA = [('emission/air', 'to air'), ('emission/water', 'to water'), ('emission/ground', 'to soil'), ('resource', 'taken from nature')]
    for f, _i in pk.envi:
        cat = pk.flow_cats[f].replace('Elementary flows/', '').replace('non-FEDEFL/', '')
        k = (pk.flow_names[f], next((j for j, (p, _t) in enumerate(MEDIA) if cat.startswith(p)), len(MEDIA)))
        if k not in at:
            at[k] = len(names)
            names.append(k[0]); where.append(k[1])
    flow_name = [at[(pk.flow_names[f], next((j for j, (p, _t) in enumerate(MEDIA) if pk.flow_cats[f].replace('Elementary flows/', '').replace('non-FEDEFL/', '').startswith(p)), len(MEDIA)))] for f, _i in pk.envi]
    pack = lambda bits: base64.b64encode(np.packbits(bits).tobytes()).decode()
    gaps = {}
    for m, (pm, cats, *_r) in METHODS.items():
        gaps[m] = {code: pack(np.array([f not in pk.methods[pm][name][1] for f, _i in pk.envi])) for code, _l, _u, name in cats}
    of = reach(pk)
    sets, index, by_ds = {}, [], {}
    for d in ids:
        bits = np.any([of(k) for k in subs[d]], axis=0) if d in subs else of(ix[d])
        b = pack(bits)
        if b not in sets:
            sets[b] = len(index); index.append(b)
        by_ds.setdefault(sets[b], []).append(d)
    json.dump({'media': [t for _p, t in MEDIA] + ['other'], 'names': names, 'where': ''.join(map(str, where)), 'flows': flow_name, 'gaps': gaps, 'sets': index,
               'datasets': {str(k): v for k, v in by_ds.items()}},
              open(os.path.join(ROOT, 'lib/factors/method-gaps.json'), 'w'), ensure_ascii=False, separators=(',', ':'))

    # 3. The list the app reads.
    ts = ['// Generated by scripts/factor-import/build_methods_297.py (R8) with migrate-297: do not edit by hand.', '',
          'export interface MethodCategory { code: string; label: string; unit: string; warn?: string }',
          'export interface MethodAbout { version: string; publisher: string; acknowledgement: string | null; note: string | null; categories: readonly MethodCategory[] }', '',
          'export const CATALOGUE_METHODS = {']
    for m, v in METHODS.items():
        ts.append(f"  {json.dumps(m)}: {{ version: {json.dumps(v[2])}, publisher: {json.dumps(v[3])}, acknowledgement: {json.dumps(v[5])}, note: {json.dumps(v[7])}, categories: [")
        ts += [f"    {{ code: {json.dumps(c)}, label: {json.dumps(lb)}, unit: {json.dumps(u)}{f", warn: {json.dumps(WARN[c])}" if c in WARN else ''} }}," for c, lb, u, _n in v[1]]
        ts.append('  ] },')
    ts += ['} satisfies Record<string, MethodAbout>', 'export type CatalogueMethod = keyof typeof CATALOGUE_METHODS', '']
    open(os.path.join(ROOT, 'lib/factors/impact-methods.ts'), 'w').write('\n'.join(ts))

    if out_dir:
        os.makedirs(out_dir, exist_ok=True)
        json.dump({d: {m: dict(zip([c[0] for c in METHODS[m][1]], map(float, values(d, m)))) for m in METHODS} for d in ids}, open(os.path.join(out_dir, 'ours.json'), 'w'))
        json.dump({m: {c[0]: pk.methods[METHODS[m][0]][c[3]][1] for c in METHODS[m][1]} for m in ('EF 3.1', 'EN 15804+A2')}, open(os.path.join(out_dir, 'ef-factors.json'), 'w'))
        json.dump({m: {c[0]: c[3] for c in v[1]} | {'': v[0]} for m, v in METHODS.items()}, open(os.path.join(out_dir, 'names.json'), 'w'))
        json.dump({f: [pk.flow_names[f], pk.flow_cats[f], w_] for f, w_ in why.items()}, open(os.path.join(out_dir, 'unpaired.json'), 'w'), ensure_ascii=False, indent=0)
    print(len(ids), 'datasets', len(paired), 'paired', len(why), 'not', len(index), 'sets', {m: len(v[1]) for m, v in METHODS.items()}, file=sys.stderr)


if __name__ == '__main__':
    main(*sys.argv[1:])
