"""EF 3.1 factors put on the Federal Elementary Flow List's flows (R8), by our own pairing.

Source: the European Commission JRC's factor list, EF-LCIAMethod_CF(EF-v3.1).xlsx (read as downloaded, never edited).
The published list that pairs the two flow lists (UNEP GLAD) states no licence, so it is not used. The rules here:

  1. A flow pairs by name, else by CAS number when that number has one substance name in EF, else by the short tables
     below. Anything else is NOT paired: it gets no factor in any category and is counted as such, never dropped.
  2. The compartment pairs by COMPARTMENT below; a substance EF does not list there gets no factor.
  3. A factor crosses only between the same units (or by the US flow's own stated conversion, kg of water to m3 at
     1000 kg, uranium kg to MJ). Ore, "compounds" and oxidation states EF does not name are not read as the element.
  4. EF's factors for a place are not used: the inventories do not say the place of an emission.
  5. Human toxicity, cancer is left out: its three datasets state no right to use them.
"""
from __future__ import annotations

import collections
import re

NO_LICENCE = 'Human toxicity, cancer'
# EF's own names -> (code, unit as the app prints it).
CATEGORIES = [
    ('Climate change', 'gwp', 'kg CO2e'),
    ('Ozone depletion', 'odp', 'kg CFC-11 eq'),
    ('Human toxicity, non-cancer', 'hh_noncancer', 'CTUh'),
    ('EF-particulate Matter', 'pm', 'disease inc.'),
    ('Ionising radiation, human health', 'ir', 'kBq U-235 eq'),
    ('Photochemical ozone formation - human health', 'smog', 'kg NMVOC eq'),
    ('Acidification', 'acid', 'mol H+ eq'),
    ('Eutrophication, terrestrial', 'eutro_land', 'mol N eq'),
    ('Eutrophication, freshwater', 'eutro_fresh', 'kg P eq'),
    ('Eutrophication marine', 'eutro_marine', 'kg N eq'),
    ('Ecotoxicity, freshwater', 'ecotox', 'CTUe'),
    ('Land use', 'land', 'points'),
    ('Water use', 'water', 'm3 water eq'),
    ('Resource use, fossils', 'fossil', 'MJ'),
    ('Resource use, minerals and metals', 'mineral', 'kg Sb eq'),
]

NAMES = {
    'particulate matter, ≤ 2.5μm': 'particles (pm2.5)',
    'particulate matter, ≤ 10μm': 'particles (pm10)',
    'particulate matter, > 2.5μm and ≤ 10μm': 'particles (pm2.5 - pm10)',
    'particulate matter, > 10μm': 'particles (> pm10)',
    'volatile organic compounds': 'volatile organic compound',
    'hydrocarbons': 'hydrocarbons (unspecified)',
    'aromatic hydrocarbons': 'hydrocarbons, aromatic',
    'sulfur hexafluoride': 'sulphur hexafluoride',
    'carbon dioxide': 'carbon dioxide (fossil)', 'carbon dioxide, biogenic': 'carbon dioxide (biogenic)',
    'methane': 'methane (fossil)', 'methane, biogenic': 'methane (biogenic)',
    'carbon monoxide': 'carbon monoxide (fossil)', 'carbon monoxide, biogenic': 'carbon monoxide (biogenic)',
    "4,4'-methylenedi(phenyl isocyanate)": "4,4'-methylenediphenyl diisocyanate",
    'tritium': 'hydrogen-3',
    'water, fresh': 'water',
}
# To water, total nitrogen and phosphorus go by EF's names for the element's total.
NUTRIENTS = {'nitrogen': 'nitrogen, total (excluding n2)', 'phosphorus': 'phosphorus, total'}
ENERGY = {
    'coal': 'hard coal', 'coal, bituminous': 'hard coal', 'coal, anthracite': 'hard coal', 'coal, sub-bituminous': 'hard coal',
    'coal, lignite': 'brown coal', 'crude oil': 'crude oil', 'oil sand': 'crude oil', 'natural gas': 'natural gas',
    'shale gas': 'natural gas', 'coalbed methane': 'natural gas', 'peat': 'peat', 'uranium': 'uranium',
}
# The names whose CAS number stands for something else in EF (elemental carbon; soil carbon; organic nitrogen).
NOT_BY_CAS = {'graphite', 'nitrogen', 'barite'}
LAND = {
    'agricultural': 'agriculture', 'grassland': 'grassland', 'shrubland': 'shrub land', 'forest': 'forest',
    'industrial': 'industrial area', 'urban': 'urban',
}
TRANSFORM = {'transformation, from forest, natural': 'from forest, natural', 'transformation, from agriculture': 'from agriculture', 'transformation, to agriculture': 'to agriculture'}


def compartment(cat: str) -> str | None:
    """EF's compartment for a Federal flow category."""
    c = cat.replace('Elementary flows/', '').replace('non-FEDEFL/', '')
    if c.startswith('emission/air'):
        if '/indoor' in c:
            return 'Emissions to air, indoor'
        if 'stratosphere' in c:
            return 'Emissions to lower stratosphere and upper troposphere'
        if '/rural' in c or '/high' in c or '/very high' in c:
            return 'Emissions to non-urban air or from high stacks'
        if '/urban' in c:
            return 'Emissions to urban air close to ground'
        return 'Emissions to air, unspecified'
    if c.startswith('emission/water'):
        if 'saline' in c or 'brackish' in c:
            return 'Emissions to sea water'
        if 'fresh water body' in c:
            return 'Emissions to fresh water'
        return 'Emissions to water, unspecified'
    if c.startswith('emission/ground'):
        if '/agricultural' in c:
            return 'Emissions to agricultural soil'
        return 'Emissions to soil, unspecified' if c == 'emission/ground' else 'Emissions to non-agricultural soil'
    if c.startswith('resource'):
        return 'resource'
    return None


def _cas(c) -> str | None:
    m = re.match(r'\s*0*(\d+)-(\d\d)-(\d)\s*$', str(c or ''))
    return '-'.join(m.groups()) if m else None


class EF:
    def __init__(self, xlsx: str):
        import openpyxl
        wb = openpyxl.load_workbook(xlsx, read_only=True)

        def rows(sheet):
            it = wb[sheet].iter_rows(values_only=True)
            head = [str(x) for x in next(it)]
            for r in it:
                if r and r[0]:
                    yield dict(zip(head, r))
        self.flows = {}
        self.at = collections.defaultdict(list)    # (name, compartment) -> uuids
        self.names = set()
        self.by_cas = collections.defaultdict(set)
        for r in rows('flows'):
            n = str(r['FLOW_name']).strip().lower()
            if n.startswith('correction flow'):
                continue
            cls = r['FLOW_class1'] if r['FLOW_class0'] == 'Land use' else 'resource' if r['FLOW_class0'] == 'Resources' else r['FLOW_class2']
            self.flows[r['FLOW_uuid']] = (n, cls, r['FLOW_propertyUnit'])
            self.at[(n, cls)].append(r['FLOW_uuid'])
            self.names.add(n)
            if _cas(r['FLOW_casnumber']):
                self.by_cas[_cas(r['FLOW_casnumber'])].add(n)
        self.cf = collections.defaultdict(dict)    # uuid -> {category: (value, direction)}
        for r in rows('lciamethods_CF'):
            if r['LCIAMethod_location'] in (None, '') and not str(r['LCIAMethod_name']).startswith(NO_LICENCE):
                self.cf[r['FLOW_uuid']].setdefault(r['LCIAMethod_name'], (float(r['CF EF3.1']), r['LCIAMethod_direction']))

    def name_for(self, name: str, cas: str | None, comp: str) -> str | None:
        n = name.strip().lower()
        if comp == 'resource' and n in ENERGY:
            return ENERGY[n]
        if 'water' in comp and n in NUTRIENTS:
            return NUTRIENTS[n]
        if n in NAMES:
            return NAMES[n]
        if n in self.names:
            return n
        k = _cas(cas)
        if k and n not in NOT_BY_CAS and not n.endswith(' ore') and len(self.by_cas.get(k, ())) == 1:
            return next(iter(self.by_cas[k]))
        return None

    def pair(self, flows: dict[str, dict], units: dict[str, str], props: dict[str, dict[str, float]], energy_props: set[str]):
        """Each Federal flow's factors, {category: {flow @id: factor per 1 of its reference unit}}, signed as the package's
        own methods are (positive for a use or a release that counts); and why the rest have none."""
        out: dict[str, dict[str, float]] = collections.defaultdict(dict)
        paired: dict[str, str] = {}
        why: dict[str, str] = {}
        for fid, f in flows.items():
            cat, name, unit = f.get('category') or '', f['name'], units.get(fid, '')
            comp = compartment(cat)
            n = name.strip().lower()
            uuid = None
            if n == 'land use':
                kind = next((v for k, v in LAND.items() if cat.endswith('/' + k)), None)
                hits = self.at.get((kind, 'Land occupation'), []) if kind else []
                uuid = hits[0] if hits else None
            elif n in TRANSFORM:
                hits = self.at.get((TRANSFORM[n], 'Land transformation'), [])
                uuid = hits[0] if hits else None
            elif comp is None:
                why[fid] = 'no compartment'
                continue
            else:
                if n == 'water' and comp == 'resource' and 'saline' in cat:
                    why[fid] = 'salt water'
                    continue
                en = self.name_for(name, f.get('cas'), comp)
                if en is None:
                    why[fid] = 'EF names no such substance'
                    continue
                hits = self.at.get((en, comp), [])
                # EF lists some flows twice (phosphorus): the one with the most factors.
                if hits:
                    uuid = max(hits, key=lambda u: len(self.cf.get(u, {})))
                    if comp == 'resource' and n in ENERGY:
                        uuid = next((u for u in hits if self.flows[u][2] == 'MJ'), uuid)
            if uuid is None:
                why[fid] = 'not in EF for this compartment'
                continue
            eu = self.flows[uuid][2]
            k = None
            if eu == unit:
                k = 1.0
            elif eu == 'm3' and unit == 'kg' and self.flows[uuid][0] == 'water':
                k = 0.001
            elif eu == 'MJ' and unit == 'kg':
                k = next((v for p, v in props.get(fid, {}).items() if p in energy_props), None)
            if k is None:
                why[fid] = f'EF is per {eu}, the inventory per {unit}'
                continue
            paired[fid] = uuid
            for c, (v, _d) in self.cf.get(uuid, {}).items():
                out[c][fid] = v * k
        return out, paired, why
