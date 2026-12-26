#!/usr/bin/env python3
"""
The hand answers of T6's fifth closed file, worked from the file itself with no code of the app and no record of it.

  python3 -I scripts/reports/closed5.py FILE.ods [LINES.json]

The rule was written before it was opened (docs/testing/v2-sprint/T6-closed-file-5.md): line n of the product weighs 10 g x n for one,
odd lines aluminium ingot, even lines hot rolled steel, the first 12 lines only. Line 1 comes 500 km by truck. The last step uses 1.5 kWh.

The file has four sheets of one form: a sentence on row 1, the headings on row 2, then a quantity, a part number, a part name and a
description in the first four columns. The first sheet is the product; the other three are checked on their check screens. Which rows are
parts was read by eye, row by row, and WHY below says so for each row with a word or an amount that is not one. The script does not take that
on trust: a part has a number AND a name in this file and no other row has both, and the rows with an amount are counted a second way.
"""
import hashlib, json, re, sys, zipfile
import xml.etree.ElementTree as ET
from decimal import Decimal as D, ROUND_HALF_UP

ALUMINIUM, STEEL, TRUCK = D('4.64662441'), D('1.55114872'), D('0.0884993171')  # USLCI, kg CO2e per kg, kg and t*km, as in closed.py
GRID = D('0.267710216774') + D('0.00002041165665') * 27 + D('0.00000272155422') * 273  # eGRID2023, SRVC, at IPCC AR6
CARRIAGE = 'has an amount and is not a part: it is the price of carriage, and nothing of it is in the product'
ON_BOX = 'a note on the price of the box in row 3, under the heading for names, with no number and no amount'
WHY = {('Purchased Parts', 24): CARRIAGE, ('Purchased Parts', 26): 'a total: the prices of rows 3 to 24',
       ('Fabricated Parts', 10): CARRIAGE, ('Fabricated Parts', 11): CARRIAGE, ('Fabricated Parts', 12): 'a price of 0 and nothing else',
       ('Fabricated Parts', 18): 'a total: the prices of rows 2 to 13, without a word beside it',
       ('PCBA', 7): 'a price of 0 and nothing else', ('PCBA', 8): 'a price of 0 and nothing else', ('PCBA', 13): 'a total: the prices of rows 3 to 6',
       ('Packaging', 8): CARRIAGE + '. The word stands under Part Number', ('Packaging', 12): 'a total: the prices of rows 3 to 9, without a word beside it',
       ('Packaging', 15): ON_BOX, ('Packaging', 17): ON_BOX, ('Packaging', 19): ON_BOX, ('Packaging', 21): ON_BOX,
       **{('Packaging', n): 'a price of 0 and nothing else' for n in (9, 10, 11, 13, 14, 16)}}
# A description says which part it is by itself, except on these rows of the first sheet: it leaves out what the thing is (3, 4, 7), or two rows share it (10, 17).
NOT_BY_DESCRIPTION = {('Purchased Parts', n) for n in (3, 4, 7, 10, 17)}
T, O, X = ('{urn:oasis:names:tc:opendocument:xmlns:%s:1.0}' % k for k in ('table', 'office', 'text'))


def sheets(path):
    """{sheet: rows}, a row being (what each cell shows, the number behind it). Repeats are written out, comments on cells are not text."""
    out = {}
    for t in ET.fromstring(zipfile.ZipFile(path).read('content.xml')).iter(T + 'table'):
        rows = out[t.get(T + 'name')] = []
        for r in t.iter(T + 'table-row'):
            cells = []
            for c in r:
                shown = ' '.join(' '.join(''.join(p.itertext()) for p in c.findall(X + 'p')).split())
                cells += [(shown, c.get(O + 'value'))] * (int(c.get(T + 'number-columns-repeated', 1)) if shown else min(int(c.get(T + 'number-columns-repeated', 1)), 40))
            rows += [cells] * min(int(r.get(T + 'number-rows-repeated', 1)), 40)
        while not any(s for s, _ in rows[-1]): rows.pop()
    return out


raw = open(sys.argv[1], 'rb').read()
print(f'{len(raw)} bytes, sha256 {hashlib.sha256(raw).hexdigest()}, git blob {hashlib.sha1(b"blob %d" % len(raw) + bytes(1) + raw).hexdigest()}')
lines, others, first = [], [], None
for sheet, rows in sheets(sys.argv[1]).items():
    first = first or sheet
    head = [s for s, _ in rows[1]]
    assert head[:4] == ['Quantity', 'Part Number', 'Part Name', 'Description'], head
    each, mine, no = head.index('Unit Cost (USD)'), [], []
    price = lambda r: (r[each][1] or r[each][0].lstrip('$')) if each < len(r) else ''  # row 17 of the first sheet has its price as words, "$0.050"
    for row, r in enumerate(rows, 1):
        at = lambda k: r[k][0] if k < len(r) else ''
        amount, number, name, note = (at(k) for k in range(4))
        if row > 2 and number and name:
            assert (sheet, row) not in WHY
            fine = [f'{number} {name}', f'{name} {number}'] + ([note] if note and (sheet, row) not in NOT_BY_DESCRIPTION else [])
            mine.append({'n': len(mine) + 1, 'sheet': sheet, 'row': row, 'name': name, 'alsoFine': fine, 'amount': amount or None, 'unit': 'piece', 'kind': 'count' if amount else 'blank',
                         'part': number, 'price': price(r) or None})
            continue
        words = ' | '.join(s for s, _ in r if s)
        why = 'a sentence of the form, on what the sheet is for' if row == 1 else 'the headings' if row == 2 else WHY[sheet, row] if words else 'blank'
        body = row > 2
        no.append({'sheet': sheet, 'row': row, 'text': body and (name or note or number) or words[:60], 'why': why, 'names': body and bool(name or note or number), 'amount': body and amount or None})
    # The second way: every row with an amount, less the ones that say freight, and the parts with no amount.
    with_amount = [n for n, r in enumerate(rows, 1) if n > 2 and r and re.fullmatch(r'\d+(\.\d+)?', r[0][0])]
    freight = [x['row'] for x in no if x['amount']]
    assert freight == [n for n in with_amount if re.search('freight', ' '.join(s for s, _ in rows[n - 1]), re.I)]
    assert not any(D(rows[n - 1][0][0]) == 0 for n in with_amount)
    assert sorted(set(with_amount) - set(freight)) == [l['row'] for l in mine if l['amount']]
    known = [l for l in mine if l['amount']]
    print(f'\n{sheet}: {len(rows)} rows, {len(mine)} lines, rows {mine[0]["row"]} to {mine[-1]["row"]}, {len(known)} with a count, {sum(D(l["amount"]) for l in known)} pieces'
          + ''.join(f'; no amount: row {l["row"]}, {l["name"]}' for l in mine if not l['amount']))
    print(f'  the other way: {len(with_amount)} rows with an amount, less {len(freight)} of freight, and {len(mine) - len(known)} with none')
    priced = sum(D(l['amount']) * D(l['price']) for l in known)
    print(f'  the parts cost {priced} USD; with the freight {priced + sum(D(rows[n - 1][0][0]) * D(price(rows[n - 1])) for n in freight)}; the totals on the sheet: ' + ', '.join(s for x in no if x['why'].startswith('a total') for s, _ in rows[x['row'] - 1] if s.startswith('$') and s != '$0.000'))
    for l in mine: print(f'  line {l["n"]}, row {l["row"]}: {l["part"]}, {l["name"]}: {l["amount"] or "no amount"}')
    for x in no:
        if x['why'] != 'blank': print(f'  not a line, row {x["row"]}, {x["text"]!r}{", amount " + x["amount"] if x["amount"] else ""}: {x["why"]}')
    print('  blank: rows ' + ', '.join(str(x['row']) for x in no if x['why'] == 'blank'))
    lines += mine
    others += no
for key in ('part', 'name'):
    seen = [l[key].lower() for l in lines]
    print(f'{len(seen)} lines on all sheets, {len(set(seen))} different: {key}' + ('' if len(seen) != len(set(seen)) else ', so no two lines share one'))

print(f'\nThe product, {first}:')
product = [l for l in lines if l['sheet'] == first]
parts, weight, truck = D(0), D(0), D(0)
for l in product[:12]:
    kg = D(l['amount']) * l['n'] / 100
    co2 = kg * (ALUMINIUM if l['n'] % 2 else STEEL)
    parts, weight = parts + co2, weight + kg
    if l['n'] == 1: truck = kg * 500 / 1000 * TRUCK
    l['kg'], l['co2'] = str(kg), f'{co2:.7f}'
    print(f'{l["n"]}. row {l["row"]}, {l["name"]}: {l["amount"]}, {kg} kg, {co2:.7f} kg CO2e')
a3 = GRID * D('1.5')
total, rest, left = parts + truck + a3, parts + truck, len(product) - 12
shown = lambda v, to='0.001': str(v.quantize(D(to), ROUND_HALF_UP))
print(f'A1 {parts:.6f}; A2 {truck:.7f}; A3 {a3:.6f}; together {total:.6f} kg CO2e; parts with a weight {weight} kg; resting on simulated weights {rest:.6f}, {rest / total * 100:.1f}%')
print(f'{len(product) + 2} inputs with the truck and the power, 14 counted, {left} not, each with no factor and no weight; with an amount not known, none')
print(f'and N more: with carbon, parts 9; with none, parts {left - 3}; of all left out, after 5 names {left - 5}, after 4 names {left - 4}')
bought, dear = sum(D(l['amount']) * D(l['price']) for l in product), sum(D(l['amount']) * D(l['price']) for l in product[12:])
print(f'by cost, the {left} not counted are {dear} of {bought} USD, {dear / bought * 100:.2f}% before the power is priced')
if len(sys.argv) > 2:
    expect = {'inputs': len(product) + 2, 'counted': 14, 'not': left, 'parts': 12, 'partsNot': left, 'a2': 1, 'a3': 1, 'noAmount': 0, 'noWeight': [left], 'simulated': 12,
              'kg': shown(total), 'restingKg': shown(rest), 'restingShare': shown(rest / total * 100, '0.1')}
    json.dump({'file': sys.argv[1], 'sha256': hashlib.sha256(raw).hexdigest(), 'product': {'sheet': first}, 'lines': lines, 'notLines': [x for x in others if x['why'] != 'blank'], 'expect': expect},
              open(sys.argv[2], 'w'), indent=0, ensure_ascii=False)
