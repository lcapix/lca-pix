#!/usr/bin/env python3
"""
The hand answers of T6's closed parts list, worked from the file itself with no code of the app and no record of it.

  python3 -I scripts/reports/closed.py BOM_LT-PAM.csv

The rule was written before the file was opened (docs/testing/v2-sprint/T6-closed-file.md): line n weighs 10 g x n for one,
odd lines aluminium ingot, even lines hot rolled steel, the last line nothing, line 1 by truck 500 km, 1.5 kWh on the last step.
"""
import csv, re, sys
from decimal import Decimal as D

ALUMINIUM, STEEL, TRUCK = D('4.64662441'), D('1.55114872'), D('0.0884993171')  # USLCI, kg CO2e per kg, kg and t*km
GRID = D('0.267710216774') + D('0.00002041165665') * 27 + D('0.00000272155422') * 273  # eGRID2023, SRVC, at IPCC AR6
rows = list(csv.DictReader(open(sys.argv[1], encoding='utf-8-sig')))
total = weight = D(0)
for n, r in enumerate(rows, 1):
    q, unit = re.match(r'([\d.]+)\s*(\w*)', r['Quantity']).groups()
    if n == len(rows):
        print(f"{r['Component']}: {q} {unit or 'piece'}, no weight and no material: not counted")
        continue
    kg = D(q) * n / 100
    co2 = kg * (ALUMINIUM if n % 2 else STEEL)
    total += co2
    weight += kg
    if n == 1:
        truck = kg * 500 / 1000 * TRUCK
    print(f"{r['Component']}: {q} {unit or 'piece'}, {kg} kg, {co2:.7f} kg CO2e")
print(f'A1 {total:.6f}; A2 {truck:.7f}; A3 {GRID * D("1.5"):.6f}; together {total + truck + GRID * D("1.5"):.6f} kg CO2e; parts with a weight {weight} kg')
