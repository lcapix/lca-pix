"""Hand answers for a real site's year (V2 sprint T7, level 2). Shares no code with the app.

    python3 -I tests/answers/expert/real_year.py <DOE workbook> <electric csv> <gas csv> <grid kg CO2e a kWh> <year>

The bills are NYC Housing Authority rows (NYC Open Data jr24-e7cr and it56-eyq4), kept outside the repository. A bill counts
for its days in the year: days from its start up to the day before its end, the end being the next bill's first day. Only
the part of a bill charged by the kWh is saved by a change that saves kWh; a gas bill gives one amount, so all of it.
A change also saves demand (kW each month) when at least half as many past recommendations of it saved demand as saved kWh;
its demand $ is its own middle share of the bills' kW charges, and no carbon is counted for it. This demand half was missing
from the first answer (commit 41eee735) and was added after the app's screen showed one; the kWh half is as first worked. A
change's share is the middle past plant of its size (FY2010 to FY2021), as in hand.py; gas is 53.1143 kg CO2e an MMBtu
(EPA hub, January 2025, AR6), 10 therms an MMBtu.
"""
import csv, datetime as dt, json, sys
from decimal import Decimal as D, getcontext, ROUND_HALF_UP
import openpyxl
getcontext().prec = 40
book_path, electric, gas, grid, year = sys.argv[1], sys.argv[2], sys.argv[3], D(sys.argv[4]), int(sys.argv[5])
CODES = {'2.4236': 'EC', '2.2511': 'E2', '2.7142': 'EC', '2.7135': 'EC', '2.4146': 'EC', '2.2437': 'E2'}
def r(x, dp): return str(D(x).quantize(D(1).scaleb(-dp), ROUND_HALF_UP))
def part(row):
    a, b = (dt.date.fromisoformat(row[k][:10]) for k in ('service_start_date', 'service_end_date'))
    days = [a + dt.timedelta(i) for i in range((b - a).days)]
    return D(sum(d.year == year for d in days)) / D(len(days))
kwh = usd_kwh = all_usd = therms = usd_gas = kw = usd_kw = D(0)
def covered(path):
    """Days of the year some bill covers. A year with holes has no figure a year: read this before the figures below."""
    days = set()
    for x in csv.DictReader(open(path)):
        a, b = (dt.date.fromisoformat(x[k][:10]) for k in ('service_start_date', 'service_end_date'))
        days |= {d for i in range((b - a).days) for d in [a + dt.timedelta(i)] if d.year == year}
    return len(days)
for x in csv.DictReader(open(electric)):
    p = part(x); kwh += p * D(x['consumption_kwh']); usd_kwh += p * D(x['kwh_charges']); all_usd += p * D(x['current_charges']); kw += p * D(x['consumption_kw']); usd_kw += p * D(x['kw_charges'])
for x in csv.DictReader(open(gas)):
    p = part(x); therms += p * D(x['consumption_therms']); usd_gas += p * D(x['current_charges'])
site = {'EC': (kwh, usd_kwh, 'kWh', grid), 'E2': (therms / 10, usd_gas, 'MMBtu', D('53.1143')), 'ED': (kw, usd_kw, 'kW-month', None)}
out = {'year': year, 'daysBilled': {'electricity': covered(electric), 'gas': covered(gas)}, 'kWh': r(kwh, 2), 'usdByTheKwh': r(usd_kwh, 2), 'usdElectricBills': r(all_usd, 2), 'kWMonths': r(kw, 4), 'usdByTheKw': r(usd_kw, 2), 'MMBtu': r(therms / 10, 4), 'usdGas': r(usd_gas, 2)}

def q(v, p):
    v = sorted(v); k = (len(v) - 1) * p; i = int(k); return v[i] + (v[min(i + 1, len(v) - 1)] - v[i]) * (k - i)
def f(x):
    try: return float(x)
    except (TypeError, ValueError): return 0.0
book = openpyxl.load_workbook(book_path, read_only=True, data_only=True)
def sheet(prefix):
    s = book[[n for n in book.sheetnames if n.upper().startswith(prefix)][0]].iter_rows(values_only=True)
    head = [str(h) for h in next(s)]
    for row in s:
        if row[head.index('ID')] not in ('WV0699', 'CC0028'): yield {h: row[i] for i, h in enumerate(head) if prefix != 'ASSE' or not h.upper().startswith('RECC')}
plants, years, recs = {}, {}, []
for p in sheet('ASSE'): plants.setdefault(p['ID'], {'fy': f(p['FY']), 'EC': f(p['EC_plant_usage']), 'ED': f(p['ED_plant_usage']), 'E2': f(p['E2_plant_usage'])})
for x in sheet('RECC'):
    years.setdefault(x['ID'], []).append(f(x['FY']))
    if f'{f(x["ARC2"]):.4f}' in CODES: recs.append(x)
past = {i for i, p in plants.items() if i in years and 2010 <= min(years[i] + [p['fy']]) and max(years[i] + [p['fy']]) <= 2021}
def middle(code, res):
    """The middle share of this energy that past plants of the site's size saved by the change, and how many said so."""
    cuts = [q([plants[i][res] for i in past if plants[i][res] > 0], k / 4) for k in (1, 2, 3)]
    band = lambda u: sum(u > c for c in cuts)
    units, cost = site[res][:2]
    shares, said = [], 0
    for x in recs:
        if x['ID'] not in past or f'{f(x["ARC2"]):.4f}' != code: continue
        saved = [(f(x[s + 'CONSERVED']), f(x[s + 'SAVED'])) for s in 'PSTQ' if str(x[s + 'SOURCCODE']) == res]
        use = plants[x['ID']][res]
        if use > 0 and sum(a for a, _ in saved) > 0 and sum(b for _, b in saved) > 0:
            said += 1
            if band(use) == band(float(units)): shares.append(sum(a for a, _ in saved) / use)
    if not shares: return None, said
    lo, mid, hi = (D(f'{q(shares, k):.6g}') for k in (.25, .5, .75))
    return {'plantsOfItsSize': len(shares), 'exact': units * mid, 'units': r(units * mid, 3), 'unit': site[res][2], 'saves': r(cost * mid, 2), 'savesFrom': r(cost * lo, 2), 'savesTo': r(cost * hi, 2)}, said
for code, res in CODES.items():
    one, said = middle(code, res)
    if one is None: out[code] = None; continue
    out[code] = {k: v for k, v in one.items() if k != 'exact'} | {'kgCo2e': r(one['exact'] * site[res][3], 3)}
    if res == 'EC' and usd_kw > 0:
        too, said_kw = middle(code, 'ED')
        if too and said_kw * 2 >= said:
            out[code] |= {'demand': {k: v for k, v in too.items() if k != 'exact'}, 'savesWithDemand': r(D(one['saves']) + D(too['saves']), 2)}
json.dump(out, sys.stdout, indent=1); print()
