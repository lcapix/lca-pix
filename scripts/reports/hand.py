#!/usr/bin/env python3
"""
A product's figures for the three reports (R11), worked again from the company's records with no code of the app.

  python3 -I scripts/reports/hand.py DATABASE ORG_ID PRODUCT_KEY PERIOD_END [GRID] [PLANT.json] > hand.json

It reads the tables themselves (PSQL, by default the local container's psql), and works out: the kilograms, the carbon as
every page shows it, how much of the inputs has no factor, the ratings' weighted figures (PACT Methodology 3.0, 4.2.3), and
every EN 15804+A2 result by module (A1 what is bought, A2 its transport, A3 what the site uses).
PLANT.json holds what a product made at a metered plant takes besides its recipe, worked by hand from the plant's bills and
machine hours: a list of {label, item, amount, unit} or {label, kg, year}. Only what is needed is read; a record this script does not understand stops it, and nothing is guessed.
"""
import json, os, subprocess, sys
from datetime import date
from decimal import Decimal as D, getcontext

getcontext().prec = 40
PSQL = os.environ.get('PSQL', 'docker exec lcapix-pg psql -U postgres').split()
db, org, key, end = sys.argv[1], int(sys.argv[2]), sys.argv[3], date.fromisoformat(sys.argv[4])
grid = sys.argv[5] if len(sys.argv) > 5 else ''


def q(sql):
    out = subprocess.run(PSQL + ['-d', db, '-At', '-c', f'select coalesce(json_agg(t), \'[]\'::json) from ({sql}) t'], capture_output=True, text=True)
    if out.returncode:
        sys.exit(out.stderr)
    return json.loads(out.stdout, parse_float=D, parse_int=D)


# IPCC AR6 (WG1, Table 7.15), 100 years: methane from burning, whose own CO2 is already counted, and nitrous oxide.
GWP_CH4, GWP_N2O = D('27.0'), D('273')
TO_KG = {'kg': D(1), 'g': D('0.001'), 't': D(1000), 'lb': D('0.45359237')}
ENERGY = {'kWh': D('3.6'), 'MJ': D(1), 'MMBtu': D('1055.05585262')}
HOURS = {'h': D(1), 'hr': D(1), 'hour': D(1), 'min': D(1) / 60, 'minute': D(1) / 60, 's': D(1) / 3600}
PIECE = {'piece', 'pieces', 'each', 'ea', 'unit', 'units', 'item(s)'}
RULES = ['supplier', 'industry', 'global', 'proxy']

items = {int(r['item_id']): r for r in q(f'select item_id, item_name, item_key, category, weight_kg::text w, stock_unit, purchase_unit, stock_per_purchase::text per, recipe_key from stock_items where org_id = {org}')}
factors = {}
for r in q(f"""select f.item_id, f.rule, g.co2e_kg::text v, g.unit, g.lci_dataset_id ds, g.region_code region, g.source, f.source_kind::text kind, f.source_year y, d.data_year dy, d.location
      from item_factors f join ghg_factors g using (factor_id) left join lci_datasets d on d.dataset_id = g.lci_dataset_id where f.org_id = {org}"""):
    factors.setdefault(int(r['item_id']), []).append(r)
prices = {int(r['item_id']): r for r in q(f"select distinct on (item_id) item_id, price::text p, per_unit u from item_prices where org_id = {org} and valid_to is null order by item_id, price_id")}
# The site's grid takes the place of the country's average for electricity: eGRID's own three gases, at IPCC AR6 over 100 years.
if grid:
    g = q(f"select co2_kg::text co2, ch4_kg::text ch4, n2o_kg::text n2o, source, extract(year from valid_from)::int y from ghg_factors where region_code = '{grid}' and unit = 'kWh' and basis = 'location' and source like 'EPA eGRID%' limit 1")
    if g:
        at_grid = {'rule': 'industry', 'v': str(D(g[0]['co2']) + D(g[0]['ch4']) * GWP_CH4 + D(g[0]['n2o']) * GWP_N2O), 'unit': 'kWh', 'ds': 'egrid2023:' + grid, 'region': grid, 'source': g[0]['source'], 'kind': 'published', 'y': g[0]['y'], 'dy': None, 'location': None}
        for f in factors.values():
            f[:] = [at_grid if x['unit'] == 'kWh' and x['region'] == 'US' else x for x in f]
recipes = {}
for r in q(f'select recipe_id, item_id, base_quantity::text base from recipes where org_id = {org} and valid_to is null order by recipe_id'):
    recipes[int(r['item_id'])] = r
inputs = {}
for r in q(f'select i.recipe_id, i.item_id, i.label, i.kind, i.quantity::text q, i.unit, i.carries_item_id carries, i.distance_km::text km, i.input_key, o.seq, o.operation_id op from recipe_inputs i left join operations o using (operation_id) where i.org_id = {org} order by o.seq, i.input_id'):
    inputs.setdefault(int(r['recipe_id']), []).append(r)
# A step that also makes something else shares everything made up to and with it, by the figure its record splits by.
splits = {}
for r in q(f"select t.recipe_id, o.seq, t.operation_id op, t.is_product own, (case t.basis when 'mass' then t.mass_kg when 'energy' then t.energy_mj else t.value_usd end)::text v from recipe_outputs t join operations o using (operation_id) where t.org_id = {org}"):
    s = splits.setdefault(int(r['recipe_id']), {}).setdefault(int(r['op']), {'seq': r['seq'], 'own': D(0), 'all': D(0)})
    s['all'] += D(r['v'])
    s['own'] += D(r['v']) if r['own'] else 0


def kept(recipe, seq):
    out = D(1)
    for s in splits.get(recipe, {}).values():
        if seq is None or seq <= s['seq']:
            out *= s['own'] / s['all']
    return out


def pieces(item, n, unit):
    if n is None:
        return None
    it = items[item]
    if it['purchase_unit'] and unit == it['purchase_unit']:
        return n * D(it['per'])
    return n if unit.lower() in PIECE else None


def mass(item, n, unit):
    if n is None:
        return None
    if unit in TO_KG:
        return n * TO_KG[unit]
    p = pieces(item, n, unit)
    return p * D(items[item]['w']) if p is not None and items[item]['w'] else None


def in_unit(item, n, unit, want):
    if n is None:
        return None
    if unit == want:
        return n
    if want in TO_KG:
        m = mass(item, n, unit)
        return None if m is None else m / TO_KG[want]
    if want in ENERGY and unit in ENERGY:
        return n * ENERGY[unit] / ENERGY[want]
    if want in HOURS and unit in HOURS:
        return n * HOURS[unit] / HOURS[want]
    if want.lower() in PIECE:
        return pieces(item, n, unit)
    return None


lines = []


def walk(item, n, path):
    rec = recipes[item]
    for i in inputs.get(int(rec['recipe_id']), []):
        if not i['item_id'] and i['kind'] == 'time':
            continue                      # a step's time: what it draws is in PLANT.json
        child, amount = int(i['item_id']) if i['item_id'] else None, None if i['q'] is None and not i['km'] else D(i['q'] or 0) * n / D(rec['base']) * kept(int(rec['recipe_id']), i['seq'])
        if child in recipes and amount is not None:
            walk(child, pieces(child, amount, i['unit']), path + [i['label']])
            continue
        f = sorted(factors.get(child, []), key=lambda x: RULES.index(x['rule']))
        if i['km']:
            kg = mass(int(i['carries']), *next((None if x['q'] is None else D(x['q']) * n / D(rec['base']) * kept(int(rec['recipe_id']), i['seq']), x['unit']) for x in inputs[int(rec['recipe_id'])] if x['item_id'] == i['carries'] and not x['km']))
            amount, unit = None if kg is None else kg / 1000 * D(i['km']), 't*km'
        else:
            unit = i['unit']
        line = {'label': ' / '.join(path + [i['label']]), 'item': child, 'module': 'A2' if i['km'] else 'A3' if items[child]['category'] in ('energy', 'consumable', 'packaging') else 'A1',
                'category': items[child]['category'], 'mass': None if i['km'] else mass(child, amount, unit), 'kg': None, 'why': None}
        pay = prices.get(child)
        paid = in_unit(child, amount, unit, pay['u']) if pay else None
        line['cost'] = None if paid is None else paid * D(pay['p'])
        if amount is None:
            line['why'] = 'no amount'      # not known is not 0: nothing can be worked out from it
        elif not f:
            line['why'] = 'no factor'
        else:
            x = f[0]
            per = in_unit(child, amount, unit, 'piece' if x['unit'].lower() in PIECE else x['unit'])
            if per is None:
                line['why'] = 'no weight'
            else:
                line.update(kg=per * D(x['v']), per=per, ds=x['ds'], rule=x['rule'], region=x['region'], source=x['source'], year=x['dy'] or x['y'], place=x['location'], kind=x['kind'])
        lines.append(line)


root = [int(r['item_id']) for r in q(f"select item_id from products where org_id = {org} and product_key = '{key}'")][0]
walk(root, D(1), [])

for x in json.load(open(sys.argv[6]), parse_float=D, parse_int=D) if len(sys.argv) > 6 else []:
    line = {'label': x['label'], 'module': 'A3', 'mass': None, 'cost': None, 'why': None, 'item': x['label'], 'category': 'energy', 'none': False}
    if 'kg' in x:
        line.update(kg=x['kg'], ds=None, rule='industry', region='US', source=x['label'], year=None)
    else:
        item = next(k for k, v in items.items() if v['item_key'] == x['item'])
        f = factors[item][0]
        line.update(item=item, kg=x['amount'] * D(f['v']), per=x['amount'], ds=f['ds'], rule=f['rule'], region=f['region'], source=f['source'], year=f['dy'] or f['y'])
    lines.append(line)
counted = [l for l in lines if l['kg'] is not None]
total = sum((l['kg'] for l in counted), D(0))
ids = sorted({l['ds'] for l in counted if l['ds']})
values = {}
for r in q("select dataset_id, category, unit, value::text v from lci_dataset_impacts where method = 'EN 15804+A2' and dataset_id in (" + ','.join(f"'{i}'" for i in ids or ['']) + ')'):
    values.setdefault(r['dataset_id'], {})[r['category']] = (D(r['v']), r['unit'])
modules = {}
for l in counted:
    for c, (v, _) in values.get(l['ds'], {}).items():
        m = modules.setdefault(c, {})
        m[l['module']] = m.get(l['module'], D(0)) + v * l['per']


def score_place(l):
    c = (l['region'] or '').upper()
    if not c:
        return None
    if c in ('GLO', 'GLOBAL'):
        return 4
    if l['rule'] == 'supplier':
        return 3 if c in ('RNA', 'NORTH AMERICA', 'RER', 'EUROPE') else 2
    if not grid:
        return None                       # where the site is is not known
    if c in ('US', grid):
        return 2
    if c in ('RNA', 'NORTH AMERICA'):
        return 3
    return None if c.startswith('US-') else 5


def score_time(l):
    if not l['year']:
        return None
    days = abs((end - date(int(l['year']), 12, 31)).days)
    return next((s for lim, s in ((366, 1), (731, 2), (1096, 3), (1461, 4)) if days <= lim), 5)


# A score a person gave stands in the rule's place while the input still has the factor it was given for.
typed = {(r['input_key'], r['indicator']): r for r in q(f"select input_key, indicator, score, factor_said from input_quality_ratings where org_id = {org} and item_id = {root} and ended_at is null")}


def scored(name, rule):
    def f(l):
        t = typed.get((items[l['item']]['item_key'], name)) if l['item'] in items else None
        return int(t['score']) if t and (t['factor_said'] == l['source'] or l['source'] in t['factor_said']) else rule(l)
    return f


dqr = {}
if total:
    absolute = sum(abs(l['kg']) for l in counted)
    for name, rule in (('technology', lambda l: 4 if l['rule'] == 'proxy' else 3), ('place', score_place), ('time', score_time)):
        f = scored(name, rule)
        dqr[name] = {'score': sum(abs(l['kg']) * (f(l) or 5) for l in counted) / absolute, 'notRatedPct': sum((abs(l['kg']) for l in counted if f(l) is None), D(0)) / absolute * 100}

# One row on the ratings for each bought item and factor, however many steps use it.
grouped = {}
for l in counted:
    grouped[l['item']] = grouped.get(l['item'], D(0)) + l['kg']

# A person's time and a fee carry no carbon of their own (the time of a step that burns or draws something has its own energy
# line), so they are in the cost and are not an input whose carbon is missing.
for l in lines:
    l['none'] = l['category'] in ('labour', 'charge')
left = [l for l in lines if l['kg'] is None and not l['none']]
parts = [l for l in lines if l['module'] == 'A1' and not l['none']]
cost = sum((l['cost'] for l in lines if l['cost'] is not None), D(0))
share = None
if left and all(l['mass'] is not None for l in parts) and all(l['module'] == 'A1' for l in left):
    share = {'by': 'mass', 'percent': sum(l['mass'] for l in left) / sum(l['mass'] for l in parts) * 100}
elif left and cost and all(l['cost'] is not None for l in left):
    share = {'by': 'cost', 'percent': sum(l['cost'] for l in left) / cost * 100}


def steps(item):
    rec = recipes[item]
    n = q(f"select count(*) n from operations where recipe_id = {rec['recipe_id']}")[0]['n']
    return n + sum(steps(int(i['item_id'])) for i in inputs.get(int(rec['recipe_id']), []) if i['item_id'] and int(i['item_id']) in recipes)


json.dump({
    'product': key, 'inputs': sum(1 for l in lines if not l['none']), 'counted': len(counted), 'notCounted': [{'label': l['label'], 'why': l['why'], 'mass': l['mass']} for l in left],
    'kg': total, 'mass': sum((l['mass'] for l in lines if l['mass'] is not None), D(0)), 'noWeight': sum(1 for l in lines if l in parts and l['mass'] is None),
    'massNotCounted': sum((l['mass'] for l in lines if l['kg'] is None and l['mass'] is not None), D(0)),
    'byCategory': {c: sum((l['kg'] for l in counted if l['category'] == c), D(0)) for c in sorted({l['category'] for l in counted})},
    # The share not counted: by weight when every part has one, else by cost when every input not counted has a price.
    'shareNotCounted': share, 'operations': steps(root),
    'enLeftOut': {'n': sum(1 for l in counted if l['ds'] not in values), 'kg': sum((l['kg'] for l in counted if l['ds'] not in values), D(0))},
    # A plain 0 for every dataset is how the catalogue keeps "no emission here has a factor": it is left out, not shown as 0.
    'en15804': {c: {**m, 'A1-A3': sum(m.values())} for c, m in sorted(modules.items()) if any(values.get(i, {}).get(c, (0,))[0] for i in ids)},
    'dqr': dqr,
    'lines': [{'label': l['label'], 'module': l['module'], 'kg': l['kg'], 'item': l['item'], 'ds': l.get('ds')} for l in lines],
    'grouped': [{'kg': kg} for kg in grouped.values() if kg],
}, sys.stdout, indent=1, default=lambda x: format(x.normalize(), 'f') if isinstance(x, D) else str(x))
print()
