#!/usr/bin/env python3
"""
The hand answers of T6's fourth closed file, worked from the file itself with no code of the app and no record of it.

  python3 -I scripts/reports/closed4.py FILE.xlsx [LINES.json]

The rule was written before it was opened (docs/testing/v2-sprint/T6-closed-file-4.md): line n of the product weighs 10 g x n for one,
odd lines aluminium ingot, even lines hot rolled steel, the first 12 lines only. Line 1 comes 500 km by truck. The last step uses 1.5 kWh.

The first sheet is the parts list, headed on its second row: a section, a type, the part's name, its quantity, a drawing and a
description. A row is a line when it names a part. A row with only a section's name is a heading. A part with no quantity is a line whose
amount is not known, and one with 0 would be no line. The second sheet names screws and inserts under "Overall Quantity" and
gives no quantity for any: it is a total never filled in, of parts that are on the first sheet, so no row of it is a line.
"""
import json, re, sys
from collections import Counter
from decimal import Decimal as D
import openpyxl

ALUMINIUM, STEEL, TRUCK = D('4.64662441'), D('1.55114872'), D('0.0884993171')  # USLCI, kg CO2e per kg, kg and t*km, as in closed.py
GRID = D('0.267710216774') + D('0.00002041165665') * 27 + D('0.00000272155422') * 273  # eGRID2023, SRVC, at IPCC AR6
flat = lambda c: ' '.join(str('' if c is None else c).split())
alike = lambda s: re.sub(r'[^a-z0-9/"]', '', s.lower())  # one name, whatever its capitals, spaces and full stops
book = openpyxl.load_workbook(sys.argv[1], data_only=True)
sheets = {ws.title: [[flat(c) for c in r] for r in ws.iter_rows(min_row=1, min_col=1, values_only=True)] for ws in book.worksheets}
title, rows = next(iter(sheets.items()))
at = next(n for n, r in enumerate(rows) if 'Quantity' in r)
head = rows[at]
part, qty, note = head.index('Part Name'), head.index('Quantity'), head.index('Description')
lines, others = [], []
for row, r in enumerate(rows, 1):
    if row <= at + 1:
        others.append({'row': row, 'why': 'the headings' if row == at + 1 else 'blank'})
    elif not r[part]:
        others.append({'row': row, 'why': f'a heading, {r[0]}' if any(r) else 'blank'})
    elif r[qty] and D(r[qty]) == 0:
        others.append({'row': row, 'why': 'a quantity of 0'})
    else:
        lines.append({'n': len(lines) + 1, 'row': row, 'name': r[part], 'amount': r[qty] or None, 'kind': 'count' if r[qty] else 'blank', 'note': r[note]})
print(f'{title}: {len(rows)} rows, {len(lines)} lines; not lines: ' + '; '.join(f'row {o["row"]}, {o["why"]}' for o in others))
known = [l for l in lines if l['amount']]
print(f'{len(known)} lines with a count, {sum(D(l["amount"]) for l in known)} pieces; no amount: ' + ', '.join(f'row {l["row"]} ({l["name"]})' for l in lines if not l['amount']))
names = Counter(alike(l['name']) for l in lines)
print(f'{len(names)} different names; {sum(1 for v in names.values() if v > 1)} names stand on more than one line, {sum(v for v in names.values() if v > 1)} lines in all; {sum(1 for l in lines if l["note"])} lines have a description')
for t, s in list(sheets.items())[1:]:
    q = s[0].index('Overall Quantity')
    print(f'{t}: {len(s)} rows, {sum(1 for r in s[1:] if r[1])} name a part, {sum(1 for r in s[1:] if r[q])} of them with a quantity')

parts, weight, once = D(0), D(0), D(0)
truck = None
for l in lines[:12] if len(lines) > 12 else lines[:-1]:
    n, factor = l['n'], ALUMINIUM if l['n'] % 2 else STEEL
    if not l['amount']:
        print(f'{n}. {l["name"]}: no amount, so not counted')
        continue
    kg = D(l['amount']) * n / 100
    parts, weight = parts + kg * factor, weight + kg
    once += sum(D(x['amount']) for x in known if alike(x['name']) == alike(l['name'])) * n / 100 * factor
    if n == 1:
        truck = kg * 500 / 1000 * TRUCK
    l['kg'] = str(kg)
    print(f'{n}. row {l["row"]}, {l["name"]}: {l["amount"]}, {kg} kg, {kg * factor:.7f} kg CO2e')
a3 = GRID * D('1.5')
total = parts + (truck or 0) + a3
counted = sum(1 for l in lines if 'kg' in l)
yes, no = counted + 1 + (truck is not None), len(lines) - counted + (truck is None)
print(f'A1 {parts:.6f}; A2 {truck:.7f}; A3 {a3:.6f}; together {total:.6f} kg CO2e; parts with a weight {weight} kg; resting on simulated weights {parts + truck:.6f}, {(parts + truck) / total * 100:.1f}%')
print(f'{len(lines) + 2} inputs with the truck and the power, {yes} counted, {no} not: {no - sum(not l["amount"] for l in lines)} with no factor and no weight, {sum(not l["amount"] for l in lines)} with no amount')
print(f'and N more: with carbon, parts {counted - 3}; with none, parts {len(lines) - counted - 3}; of all left out, after 5 names {no - 5}, after 4 names {no - 4}; parts with no weight on record {len(lines) - counted}')
print(f'NOT the answer, and what one part for one name would give: A1 {once:.6f}, together {once + truck + a3:.6f} and more for the truck')
if len(sys.argv) > 2:
    json.dump({'sheet': title, 'lines': lines, 'notLines': others}, open(sys.argv[2], 'w'), indent=0, ensure_ascii=False)
