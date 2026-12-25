"""Hand answers for the expert (V2 sprint T7), worked before the engine was written. Shares no code with the app.

    python3 -I tests/answers/expert/hand.py <corpus dir> > tests/answers/expert/hand.json

Plain sums only: the plant's own files, the DOE workbook read row by row, and the two cited figures written below.
"""
import glob, json, re, subprocess, sys
from decimal import Decimal as D, getcontext, ROUND_HALF_UP
import openpyxl
getcontext().prec = 40
corpus = sys.argv[1]
def r(x, dp): return str(D(x).quantize(D(1).scaleb(-dp), ROUND_HALF_UP))
out = {}

# 1. CC0015's spent solvent (SIMULATED manifests and invoices). AP-42 section 4.7 (EPA, 1/95): "The amount of solvent
#    recovered from the waste varies from about 40 to 99 percent". The figure is the low end; 99 percent is the most.
LOW, HIGH = D('0.40'), D('0.99')
gallons = D(0)
for f in sorted(glob.glob(f'{corpus}/base-plant-cc0015/CC0015-waste-manifest-2023-Q?-simulated.json')):
    m = json.load(open(f)); m = m if isinstance(m, dict) else m[0]
    for w in m['wastes']:
        assert w['quantity']['unitOfMeasurement']['code'] == 'G'
        gallons += D(str(w['quantity']['quantity']))
hauler = D(0)
for f in sorted(glob.glob(f'{corpus}/base-plant-cc0015/CC0015-waste-invoice-2023-Q?-simulated.pdf')):
    t = subprocess.run(['pdftotext', '-layout', f, '-'], capture_output=True, text=True).stdout
    hauler += D(re.findall(r'(?im)^\s*(?:total|amount due|invoice total)\b[^\n]*?\$?\s*([\d,]+\.\d{2})\s*$', t)[-1].replace(',', ''))
kg = gallons * D('3.785411784') * D('0.78')          # NIOSH Pocket Guide, Stoddard solvent, specific gravity 0.78
co2e = kg * D('8.770287241957')                      # kg CO2e a kg: the waste answer set of 2026-12-10
out['cc0015Solvent'] = {
    'gallons': str(gallons), 'thrownAwayKg': r(kg, 4), 'haulerPaid': r(hauler, 2), 'thrownAwayKgCo2e': r(co2e, 3),
    'saves': r(hauler * LOW, 2), 'savesAtMost': r(hauler * HIGH, 2), 'kgCo2e': r(co2e * LOW, 3), 'kgCo2eAtMost': r(co2e * HIGH, 3),
    'boughtAgain': None, 'why': 'no purchase of this solvent is in the plant\'s records', 'simulated': True}

# 2. A made-up shop with both halves on record: 1,000 kg of spent mineral spirits, $4,000.00 to the hauler and 5 kg CO2e a
#    kg thrown away; 1,500 kg of mineral spirits bought for $4,500.00 at 2 kg CO2e a kg. 400 kg come back.
back = D(1000) * LOW
out['madeUpShop'] = {'comesBackKg': str(back), 'thrownAway': {'saves': r(D(4000) * LOW, 2), 'kgCo2e': r(back * 5, 3)},
    'boughtAgain': {'saves': r(back * D(4500) / D(1500), 2), 'kgCo2e': r(back * 2, 3)},
    'saves': r(D(4000) * LOW + back * 3, 2), 'kgCo2e': r(back * 5 + back * 2, 3)}
# The same shop buys only 300 kg: no more than it buys can be saved on buying.
out['madeUpShopBuysLess'] = {'boughtAgain': {'saves': r(D(300) * 3, 2), 'kgCo2e': r(D(300) * 2, 3)}, 'saves': r(D(1600) + 900, 2), 'kgCo2e': r(D(2000) + 600, 3)}

# 3. Two changes on CC0015's year from its DOE record: 1,925,687 kWh for $140,048.17; 8,327 MMBtu for $102,130. The share is
#    the middle past plant of its size (FY2010 to FY2021), found here with plain lists.
def q(v, p):
    v = sorted(v); k = (len(v) - 1) * p; i = int(k); return v[i] + (v[min(i + 1, len(v) - 1)] - v[i]) * (k - i)
book = openpyxl.load_workbook(f'{corpus}/itac/ITAC_Database_20260830.xlsx', read_only=True, data_only=True)
def sheet(prefix):
    s = book[[n for n in book.sheetnames if n.upper().startswith(prefix)][0]].iter_rows(values_only=True)
    head = [str(h) for h in next(s)]
    keep = [i for i, h in enumerate(head) if not h.upper().startswith('RECC')] if prefix == 'ASSE' else range(len(head))
    for row in s:
        if row[head.index('ID')] in ('WV0699', 'CC0028'): continue
        yield {head[i]: row[i] for i in keep}
def f(x):
    try: return float(x)
    except (TypeError, ValueError): return 0.0
plants, years, recs = {}, {}, []
for p in sheet('ASSE'):
    if p['ID'] not in plants: plants[p['ID']] = {'fy': f(p['FY']), 'EC': f(p['EC_plant_usage']), 'E2': f(p['E2_plant_usage'])}
for x in sheet('RECC'):
    years.setdefault(x['ID'], []).append(f(x['FY']))
    if f'{f(x["ARC2"]):.4f}' in ('2.4236', '2.2511'): recs.append(x)
past = {i for i, p in plants.items() if i in years and 2010 <= min(years[i] + [p['fy']]) and max(years[i] + [p['fy']]) <= 2021}
out['pastPlants'] = len(past)
site = {'EC': (D(1925687), D('140048.17'), 'kWh'), 'E2': (D(8327), D(102130), 'MMBtu')}
for code, res in (('2.4236', 'EC'), ('2.2511', 'E2')):
    cuts = [q([plants[i][res] for i in past if plants[i][res] > 0], k / 4) for k in (1, 2, 3)]
    band = lambda u: sum(u > c for c in cuts)
    shares = []
    for x in recs:
        if x['ID'] not in past or f'{f(x["ARC2"]):.4f}' != code: continue
        saved = [(f(x[s + 'CONSERVED']), f(x[s + 'SAVED'])) for s in 'PSTQ' if str(x[s + 'SOURCCODE']) == res]
        use = plants[x['ID']][res]
        if use > 0 and sum(a for a, _ in saved) > 0 and sum(b for _, b in saved) > 0 and band(use) == band(float(site[res][0])): shares.append(sum(a for a, _ in saved) / use)
    lo, mid, hi = (D(f'{q(shares, k):.6g}') for k in (.25, .5, .75))
    units, cost, unit = site[res]
    out['cc0015 ' + code] = {'pastPlantsOfItsSize': len(shares), 'share': [str(lo), str(mid), str(hi)], 'units': r(units * mid, 4), 'unit': unit, 'saves': r(cost * mid, 2), 'savesFrom': r(cost * lo, 2), 'savesTo': r(cost * hi, 2)}
json.dump(out, sys.stdout, indent=1); print()
