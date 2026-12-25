#!/usr/bin/env python3
"""
The hand answers of T6's third closed file, worked from the file itself with no code of the app and no record of it.

  python3 -I scripts/reports/closed3.py FILE.csv PRODUCT_COLUMN [LINES.json]

The file gives each model of a family a column of its own, and a row says in each how much of the part that model has. The rule was
written before it was opened (docs/testing/v2-sprint/T6-closed-file-3.md): line n of the product weighs 10 g x n for one, odd lines
aluminium ingot, even lines hot rolled steel, the first 12 lines only. Line 1 comes 500 km by truck. The last step uses 1.5 kWh.

A row is a line of the product when it names a part and its cell for the product is neither 0 nor blank. A cell that is a number is a
count of pieces. A cell that is a length ("120mm L") is an amount, and a weight for one piece does not weigh it. A cell with words
alone ("TBD") says the product has the part and not how much. Neither is counted, and nothing is made up for it.
"""
import csv, json, re, sys
from collections import Counter
from decimal import Decimal as D

ALUMINIUM, STEEL, TRUCK = D('4.64662441'), D('1.55114872'), D('0.0884993171')  # USLCI, kg CO2e per kg, kg and t*km, as in closed.py
GRID = D('0.267710216774') + D('0.00002041165665') * 27 + D('0.00000272155422') * 273  # eGRID2023, SRVC, at IPCC AR6
rows = list(csv.reader(open(sys.argv[1], encoding='utf-8-sig', newline='')))
head = rows[0]
col, part = head.index(sys.argv[2]), head.index('Description')


def kind(cell):
    s = cell.strip()
    if not s: return 'blank'
    if re.fullmatch(r'\d+(\.\d+)?', s): return 'count' if D(s) else 'zero'
    return 'length' if re.match(r'\d+(\.\d+)? ?(mm|cm|m|in|ft)\b', s) else 'words only'


body = [(n, r) for n, r in enumerate(rows, 1) if n > 1 and any(re.search(r'\w', c) for c in r)]  # a row of dashes names no part
print(f'{len(rows)} rows: 1 of headings, {len(rows) - 1 - len(body)} with no part in it, {len(body)} with a part')
for p in head[head.index(sys.argv[2]):]:
    c = Counter(kind(r[head.index(p)]) for _, r in body)
    print(f'  {p}: ' + ', '.join(f'{c[k]} {k}' for k in ('count', 'length', 'words only', 'zero', 'blank')))
lines, total, weight, truck, counted = [], D(0), D(0), None, 0
for row, r in body:
    k = kind(r[col])
    if k in ('zero', 'blank'): continue
    n = len(lines) + 1
    lines.append({'n': n, 'row': row, 'name': ' '.join(r[part].split()), 'amount': r[col].strip(), 'kind': k})
    if n > 12: continue
    if k != 'count':
        print(f'{n}. {lines[-1]["name"]}: {r[col].strip()!r}, {k}; {n * 10} g for one weighs nothing known: not counted')
        continue
    kg = D(r[col]) * n / 100
    co2 = kg * (ALUMINIUM if n % 2 else STEEL)
    total, weight, counted = total + co2, weight + kg, counted + 1
    if n == 1: truck = kg * 500 / 1000 * TRUCK
    print(f'{n}. {lines[-1]["name"]}: {r[col]}, {kg} kg, {co2:.7f} kg CO2e')
a3 = GRID * D('1.5')
k = Counter(l['kind'] for l in lines)
print(f'{len(lines)} lines: {k["count"]} with a count, {sum(int(l["amount"]) for l in lines if l["kind"] == "count")} pieces; {k["length"]} with a length; {k["words only"]} with no amount')
print(f'A1 {total:.6f}; A2 {"not known: line 1 has no amount to weigh" if truck is None else f"{truck:.7f}"}; A3 {a3:.6f}; together {total + (truck or 0) + a3:.6f} kg CO2e; parts with a known weight {weight} kg; the simulated weights carry {(total + (truck or 0)) / (total + (truck or 0) + a3) * 100:.1f}%')
yes, no = counted + 1 + (truck is not None), len(lines) - counted + (truck is None)
print(f'{len(lines) + 2} inputs with the truck and the power, {yes} counted, {no} not; and N more: with carbon, parts {counted - 3}; with none, parts {len(lines) - counted - 3}; of all left out, after 5 names {no - 5}, after 4 names {no - 4}')
if len(sys.argv) > 3:
    json.dump({'lines': lines, 'notLines': [{'row': n, 'why': f'its cell for {sys.argv[2]} is {r[col].strip() or "blank"}'} for n, r in body if kind(r[col]) in ('zero', 'blank')]}, open(sys.argv[3], 'w'), indent=0)
