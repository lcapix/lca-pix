#!/usr/bin/env python3
"""
The hand answers of T6's sixth closed file, worked from the file itself with no code of the app and no record of it.

  python3 -I closed6.py FILE.ods [LINES.json]

The rule was written before it was opened (docs/testing/v2-sprint/T6-closed-file-6.md): line n of the product weighs 10 g x n for one,
odd lines aluminium ingot, even lines hot rolled steel, the first 12 lines only. Two lines with one part number are one part, which has the
weight of the first of them on both. Line 1 comes 500 km by truck. The last step uses 1.5 kWh.

The file has one sheet: the headings on row 1 (Part Number, Description, Quantity, Units, Comments) and a part on every row from 2 to 132.
All 132 rows were read by eye. What the eye found is written below as WHY, METRES, NO_UNIT, ONE_PART and TWO_LINED, and the script does not take
it on trust: each of them is asserted against the file, and the amounts are counted a second way, from the raw text of the file.
"""
import hashlib, json, re, sys, zipfile
import xml.etree.ElementTree as ET
from decimal import Decimal as D, ROUND_HALF_UP

ALUMINIUM, STEEL, TRUCK = D('4.64662441'), D('1.55114872'), D('0.0884993171')  # USLCI, kg CO2e per kg, kg and t*km, as in closed5.py
GRID = D('0.267710216774') + D('0.00002041165665') * 27 + D('0.00000272155422') * 273  # eGRID2023, SRVC, at IPCC AR6
SHEET, HEAD = 'Witbox BOM', ['Part Number', 'Description', 'Quantity', 'Units', 'Comments']
WHY = {(SHEET, 1): 'the headings'}  # the only row with words that is not a line
METRES = {30: '0.079', 35: '0.02', 57: '1.38'}  # tube cut to a length: the only rows whose unit is not PCs
NO_UNIT = {47: '3', 58: '1'}  # nothing stands under Units: a setscrew and a cable chain, read as pieces
ONE_PART = {'C04H020006': [3, 106], 'C04H050009': [27, 51], 'C04A010001': [56, 99, 113], 'C04H030026': [78, 124]}  # one number on several rows
TWO_LINED = {43: 'DC Blower Fan RB5015B12M+ 40 mm', 98: 'Screw 4.8x9.5 - ISO - 4762/DIN-912'}  # a cell of two lines of text: the first says which part it is
T, O, X, S = ('{urn:oasis:names:tc:opendocument:xmlns:%s:1.0}' % k for k in ('table', 'office', 'text', 'style'))
flat = lambda s: ' '.join(s.split())
same = lambda s: re.sub(r'\W+', '', s).lower()


def words(e):
    """The text of a paragraph. Several spaces in a row are kept in the file as an element of their own, and so is a tab or a new line."""
    return (e.text or '') + ''.join((' ' if c.tag in (X + 's', X + 'tab', X + 'line-break') else words(c)) + (c.tail or '') for c in e)


def sheets(root):
    """{sheet: rows}, a row being (what each cell shows, the number behind it). Repeats are written out."""
    out = {}
    for t in root.iter(T + 'table'):
        rows = out[t.get(T + 'name')] = []
        for r in t.iter(T + 'table-row'):
            cells = []
            for c in r:
                cells += [(flat(' '.join(words(p) for p in c.findall(X + 'p'))), c.get(O + 'value'))] * min(int(c.get(T + 'number-columns-repeated', 1)), 40)
            rows += [cells] * min(int(r.get(T + 'number-rows-repeated', 1)), 40)
        while rows and not any(s for s, _ in rows[-1]): rows.pop()
    return out


raw = open(sys.argv[1], 'rb').read()
sha = hashlib.sha256(raw).hexdigest()
print(f'{len(raw)} bytes, sha256 {sha}, git blob {hashlib.sha1(b"blob %d" % len(raw) + bytes(1) + raw).hexdigest()}')
text = zipfile.ZipFile(sys.argv[1]).read('content.xml').decode('utf-8')
root = ET.fromstring(text)
# Nothing is hidden, merged, struck out, commented on or worked by a formula.
assert not [e for e in root.iter() if e.get(T + 'visibility') or e.get(T + 'formula') or e.get(T + 'number-rows-spanned') or e.get(T + 'number-columns-spanned')]
assert not list(root.iter(O + 'annotation')) and not list(root.iter(T + 'covered-table-cell')) and 'line-through' not in text
assert [e.get(T + 'display') for e in root.iter(S + 'table-properties')] == ['true']

book = sheets(root)
assert list(book) == [SHEET]
rows, lines, others = book[SHEET], [], []
assert [s for s, _ in rows[0]][:5] == HEAD and not any(s for r in rows for s, _ in r[5:])
for row, r in enumerate(rows, 1):
    number, name, amount, unit, comment = ((r[k][0] if k < len(r) else '') for k in range(5))
    if (SHEET, row) in WHY or not any(s for s, _ in r):
        others.append({'sheet': SHEET, 'row': row, 'text': ' | '.join(s for s, _ in r if s)[:80], 'why': WHY.get((SHEET, row), 'blank'), 'names': False, 'amount': None})
        continue
    # A line: it has a part number, a name and an amount above 0, and the amount shown is the number saved behind it.
    assert re.fullmatch(r'[A-Z0-9]{7,10}', number) and re.search('[A-Za-z]{2}', name), (row, number, name)
    assert re.fullmatch(r'\d+(\.\d+)?', amount) and D(amount) == D(r[2][1]) and D(amount) > 0, (row, amount, r[2])
    assert (unit == 'm') == (row in METRES) and (unit == '') == (row in NO_UNIT) and unit in ('PCs', 'm', ''), (row, unit)
    assert {**METRES, **NO_UNIT}.get(row, amount) == amount and (unit == 'm' or '.' not in amount), (row, amount)
    fine = [f'{number} {name}', f'{name} {number}'] + ([f'{name} {comment}'] if comment else [])
    if row in TWO_LINED:
        assert name.startswith(TWO_LINED[row] + ' ')
        fine.append(TWO_LINED[row])
    lines.append({'n': len(lines) + 1, 'sheet': SHEET, 'row': row, 'name': name, 'alsoFine': fine, 'amount': amount, 'unit': 'm' if unit == 'm' else 'piece', 'kind': 'count', 'part': number})
assert sorted([l['row'] for l in lines] + [x['row'] for x in others]) == list(range(1, len(rows) + 1))

# One number on several rows is one part. No other number is there twice, in any spelling, and no other name.
by = {}
for l in lines: by.setdefault(l['part'].upper(), []).append(l)
assert {k: [l['row'] for l in v] for k, v in by.items() if len(v) > 1} == ONE_PART
called = {}
for l in lines: called.setdefault(same(l['name']), set()).add(l['part'])
assert all(len(v) == 1 for v in called.values()), [k for k, v in called.items() if len(v) > 1]
for v in by.values():
    for l in v:
        more = sorted({o['name'] for o in v} - {l['name']})
        if more: l['alsoInFile'] = more  # the name of the same part on its other row: not on this row, see the write-up

# The second way: the amounts straight from the raw text of the file, with no rows and no columns, added up by unit.
values = [D(v) for v in re.findall(r'office:value="([^"]+)"', text)]
units = {u: len(re.findall(f'<text:p>{u}</text:p>', text)) for u in ('PCs', 'm')}
pieces, metres = [l for l in lines if l['unit'] == 'piece'], [l for l in lines if l['unit'] == 'm']
total_of = lambda ls: sum(D(l['amount']) for l in ls)
assert len(values) == len(lines) and sum(values) == total_of(pieces) + total_of(metres)
assert units == {'PCs': len(pieces) - len(NO_UNIT), 'm': len(metres)} and sum(v for v in values if v % 1) == total_of(metres)
print(f'\n{SHEET}: {len(rows)} rows, {len(lines)} lines, rows {lines[0]["row"]} to {lines[-1]["row"]}; {len(pieces)} in pieces, {total_of(pieces)} pieces; {len(metres)} in metres, {total_of(metres)} m')
print(f'  the other way: {len(values)} numbers in the file, {units["PCs"]} with PCs, {units["m"]} with m and {len(values) - sum(units.values())} with no unit; together {sum(values)}')
print(f'  {len(by)} different part numbers; on more than one row: ' + '; '.join(f'{k} rows {", ".join(map(str, v))}, {total_of(by[k])} in all' for k, v in ONE_PART.items()))
for l in lines: print(f'  line {l["n"]}, row {l["row"]}: {l["part"]}, {l["name"]}: {l["amount"]} {l["unit"]}')
for x in others: print(f'  not a line, row {x["row"]}, {x["text"]!r}: {x["why"]}')

print('\nThe product:')
weighs, parts, weight, truck, aluminium, counted = {}, D(0), D(0), D(0), D(0), []
for l in lines[:12]: weighs.setdefault(l['part'], l['n'])  # the number of the line whose weight and material the part has
for l in lines:
    n = weighs.get(l['part'])
    if n is None or l['unit'] != 'piece': continue
    kg = D(l['amount']) * n / 100
    co2 = kg * (ALUMINIUM if n % 2 else STEEL)
    parts, weight, aluminium = parts + co2, weight + kg, aluminium + (kg if n % 2 else 0)
    if l['n'] == 1: truck = kg * 500 / 1000 * TRUCK
    l['kg'], l['co2'] = str(kg), f'{co2:.7f}'
    counted.append(l)
    print(f'{l["n"]}. row {l["row"]}, {l["name"]}: {l["amount"]} x {n * 10} g, {kg} kg, {co2:.7f} kg CO2e' + (f', by the weight of line {n}, the same part' if n != l['n'] else ''))
a3 = GRID * D('1.5')
total, rest, left = parts + truck + a3, parts + truck, len(lines) - len(counted)
assert abs(aluminium * ALUMINIUM + (weight - aluminium) * STEEL - parts) < D('1e-20')
shown = lambda v, to='0.001': str(v.quantize(D(to), ROUND_HALF_UP))
print(f'A1 {parts:.6f} ({aluminium} kg aluminium, {weight - aluminium} kg steel); A2 {truck:.7f}; A3 {a3:.6f}; together {total:.6f} kg CO2e; parts with a weight {weight} kg; resting on simulated weights {rest:.6f}, {rest / total * 100:.1f}%')
print(f'{len(lines) + 2} inputs with the truck and the power, {len(counted) + 2} counted, {left} not; with an amount not known, none')
print(f'different parts: {len(by)}, {len(weighs)} with a weight, {len(by) - len(weighs)} without')
print(f'and N more: with carbon, parts {len(counted) - 3} (different parts {len(weighs) - 3}); with none, parts {left - 3} (different parts {len(by) - len(weighs) - 3}); of all left out, after 5 names {left - 5}, after 4 names {left - 4}')
if len(sys.argv) > 2:
    expect = {'inputs': len(lines) + 2, 'counted': len(counted) + 2, 'not': left, 'parts': len(counted), 'partsNot': left, 'a2': 1, 'a3': 1, 'noAmount': 0, 'noWeight': [left], 'simulated': len(weighs),
              'kg': shown(total), 'restingKg': shown(rest), 'restingShare': shown(rest / total * 100, '0.1')}
    json.dump({'file': sys.argv[1], 'sha256': sha, 'product': {'sheet': SHEET}, 'lines': lines, 'notLines': [x for x in others if x['why'] != 'blank'], 'expect': expect},
              open(sys.argv[2], 'w'), indent=0, ensure_ascii=False)
