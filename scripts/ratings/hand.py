#!/usr/bin/env python3
"""
The data quality ratings of 20 real inputs, worked with no code of the app: the check on lib/workspace/quality.ts.

  python3 -I scripts/ratings/hand.py docs/testing/v2-sprint/T6-ratings.csv

The rules are read off the PACT Methodology 3.0, section 4.2.3, Table 12 (scores) and Table 13 (the weighted figure).
The scores in the file were written first, by reading each record; this works them again from the facts beside them and
says where the two differ. An empty score is "not rated"; in the product's figure it counts as 5, as section 4.2.3 says.
"""
import csv, sys
from datetime import date
from decimal import Decimal, ROUND_HALF_UP

SITE = {'country': 'US', 'grid': 'SRVC'}
PCF_END = {'X1': date(2026, 12, 25), 'X2': date(2023, 12, 31), 'X3': date(2023, 12, 31)}
SUBREGIONS = set('AKGD AKMS AZNM CAMX ERCT FRCC HIMS HIOA MROE MROW NEWE NWPP NYCW NYLI NYUP PRMS RFCE RFCM RFCW RMPA SPNO SPSO SRMV SRMW SRSO SRTV SRVC'.split())
REGIONS_WITH_US = {'RNA', 'NORTH AMERICA'}
WORLD = {'GLO', 'GLOBAL'}
SCORES = ('technology', 'place', 'time')


def by_days(days):
    for limit, score in ((366, 1), (731, 2), (1096, 3), (1461, 4)):
        if days <= limit:
            return score
    return 5


def technology(r):
    if r['basis'] == 'spend':
        return None
    if r['basis'] == 'supplier' and r['primary_share'] and Decimal(r['primary_share']) > 0:
        return 2
    return 3


def place(r):
    c = r['code'].upper()
    if r['basis'] == 'spend':
        return None
    if r['basis'] == 'bills_share':  # the site's own grid and the US gas factor: the country at best
        return 2
    if not c:
        return None
    if c in WORLD:
        return 4
    if r['basis'] == 'supplier':     # the maker's own figure stands for its own place
        return 3 if c in REGIONS_WITH_US else 2
    if c in ('US', SITE['grid']):
        return 2
    if c in SUBREGIONS:
        return 5
    if c in REGIONS_WITH_US:
        return 3
    if c.startswith('US-'):          # a part of the US: the record does not say if the site is in it
        return None
    return 5


def time(r):
    end = PCF_END[r['product']]
    if r['data_year'] and not (r['basis'] == 'bills_share' and r['issued']):
        return by_days(abs((end - date(int(r['data_year']), 12, 31)).days))
    if r['issued']:                  # its data are no newer than the day it was issued
        latest = date.fromisoformat(r['issued']) if '-' in r['issued'] else date(int(r['issued']), 12, 31)
        return 5 if (end - latest).days > 1461 else None
    return None


def main(path):
    rows = list(csv.DictReader(open(path, newline='')))
    wrong = 0
    for r in rows:
        got = {'technology': technology(r), 'place': place(r), 'time': time(r)}
        for k in SCORES:
            hand = int(r[k]) if r[k] else None
            if got[k] != hand:
                wrong += 1
                print(f"{r['n']} {r['input']}: {k} is {hand} by hand and {got[k]} by the rules")
    print(f'{len(rows)} inputs, {len(rows) * 3} scores, {wrong} different')
    for p in ('X1', 'X2'):
        mine = [(Decimal(r['amount']) * Decimal(r['kg_per_unit']), r) for r in rows if r['product'] == p and r['kg_per_unit']]
        total = sum(abs(kg) for kg, _ in mine)
        said = []
        for k in SCORES:
            f = sum(abs(kg) * (int(r[k]) if r[k] else 5) for kg, r in mine) / total
            none = sum(abs(kg) for kg, r in mine if not r[k]) / total * 100
            said.append(f"{k} {f.quantize(Decimal('0.01'), ROUND_HALF_UP)} ({none.quantize(Decimal('0.1'), ROUND_HALF_UP)}% of the carbon not rated)")
        print(f'{p}: {total.normalize():f} kg CO2e; ' + '; '.join(said))
    return 1 if wrong else 0


sys.exit(main(sys.argv[1]))
