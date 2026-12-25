#!/usr/bin/env python3
"""
The hand answers of T6's closed parts lists, worked from the file itself with no code of the app and no record of it.

  python3 -I scripts/reports/closed.py FILE.csv [NAME_COLUMN [ENCODING]]

The rule was written before each file was opened (docs/testing/v2-sprint/T6-closed-file.md and T6-closed-file-2.md): line n
weighs 10 g x n for one, odd lines aluminium ingot, even lines hot rolled steel, in the first 12 lines only; with 12 lines or
fewer the last gets nothing. Line 1 comes 500 km by truck, and the last step uses 1.5 kWh.
"""
import csv, re, sys
from decimal import Decimal as D

ALUMINIUM, STEEL, TRUCK = D('4.64662441'), D('1.55114872'), D('0.0884993171')  # USLCI, kg CO2e per kg, kg and t*km
GRID = D('0.267710216774') + D('0.00002041165665') * 27 + D('0.00000272155422') * 273  # eGRID2023, SRVC, at IPCC AR6
name = sys.argv[2] if len(sys.argv) > 2 else 'Component'
rows = list(csv.DictReader(open(sys.argv[1], encoding=sys.argv[3] if len(sys.argv) > 3 else 'utf-8-sig')))
total = weight = pieces = D(0)
counted = 0
for n, r in enumerate(rows, 1):
    q, unit = re.match(r'([\d.]+)\s*(\w*)', r['Quantity']).groups()
    pieces += D(q)
    if n > 12 or n == len(rows):
        print(f"{n}. {r[name] or '(no ' + name + ')'}: {q} {unit or 'piece'}, no weight and no material: not counted")
        continue
    kg = D(q) * n / 100
    co2 = kg * (ALUMINIUM if n % 2 else STEEL)
    total += co2
    weight += kg
    counted += 1
    if n == 1:
        truck = kg * 500 / 1000 * TRUCK
    print(f"{n}. {r[name]}: {q} {unit or 'piece'}, {kg} kg, {co2:.7f} kg CO2e")
print(f'A1 {total:.6f}; A2 {truck:.7f}; A3 {GRID * D("1.5"):.6f}; together {total + truck + GRID * D("1.5"):.6f} kg CO2e; parts with a weight {weight} kg')
print(f'{len(rows)} lines, {pieces} in all; {len(rows) + 2} inputs with the truck and the power, {counted + 2} counted, {len(rows) - counted} not')
