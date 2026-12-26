#!/usr/bin/env python3
"""
The hand answers of T6's seventh closed file, worked from the file itself with no code of the app and no record of it.

  python3 -I closed7.py FILE.tsv [LINES.json]

The rule was written before it was opened (docs/testing/v2-sprint/T6-closed-file-7.md): line n of the product weighs 10 g x n for one,
odd lines aluminium ingot, even lines hot rolled steel, the first 12 lines only. Line 1 comes 500 km by truck. The last step uses 1.5 kWh.

The file is plain text set apart by tabs, one list: the headings on row 1 (Part number, Quantity, Description, Source) and something on every row
from 2 to 49. All 49 rows were read by eye. What the eye found is written below as WHY, NOT_ONE, BARE_TAIL and SHORT, and the script does not take it
on trust: each of them is asserted against the file, and the amounts are counted a second way, from the raw text with no rows and no columns.
"""
import csv, hashlib, io, json, os, re, sys
from decimal import Decimal as D, ROUND_HALF_UP

ALUMINIUM, STEEL, TRUCK = D('4.64662441'), D('1.55114872'), D('0.0884993171')  # USLCI, kg CO2e per kg, kg and t*km, as in closed6.py
GRID = D('0.267710216774') + D('0.00002041165665') * 27 + D('0.00000272155422') * 273  # eGRID2023, SRVC, at IPCC AR6
SHEET, HEAD = 'csv', ['Part number', 'Quantity', 'Description', 'Source']  # "csv" is what the checking scripts call the one sheet of a text file
NONE = 'its amount is 0, so by rule 5 it is not a line'
WHY = {  # every row with words that is not a line, and why
    1: 'the headings',
    4: f'{NONE}: the left tray for a focus at 75 cm; the one for 25 cm, row 6, has the amount 1',
    5: f'{NONE}: the right tray for a focus at 75 cm; the one for 25 cm, row 7, has the amount 1',
    15: f'{NONE}: the main body of a simplified optics part',
    16: f'{NONE}: the driver board mount of the simplified kind',
    17: f'{NONE}: the DP port holder of the simplified kind',
}
NOT_ONE = {3: 2, 20: 2, 21: 2, 22: 2, 23: 2, 36: 28, 37: 2, 38: 36, 39: 2, 40: 2, 41: 21, 42: 2}  # the amounts of the lines that are not 1, as read by eye
PRINTED = range(2, 32)  # the rows whose description ends in a word for 3D printing; no other row does
BARE_TAIL = {9: ' - 3D PRINT', 22: ' 3DPRINT', 23: ' 3DPRINT'}  # that ending where it is not written " - 3DPRINT"
SHORT = {14: 3, 15: 3, 16: 3, 44: 5}  # rows with a cell too few (nothing under Source) or an empty one too many
flat = lambda s: ' '.join(s.split())
same = lambda s: re.sub(r'\W+', '', s).lower()

raw = open(sys.argv[1], 'rb').read()
sha = hashlib.sha256(raw).hexdigest()
print(f'{len(raw)} bytes, sha256 {sha}, git blob {hashlib.sha1(b"blob %d" % len(raw) + bytes(1) + raw).hexdigest()}')
text = raw.decode('ascii')  # no letter outside plain ASCII, no mark at the start, no quotes: so no cell can hold a tab or a line break
assert '"' not in text and text.count('\r\n') == text.count('\r') == text.count('\n') and not text.endswith('\n')
assert not [c for c in text if ord(c) < 32 and c not in '\t\r\n']
rows = [r.split('\t') for r in text.split('\r\n')]
assert rows == list(csv.reader(io.StringIO(text, newline=''), delimiter='\t'))  # the standard reader sees the same rows and cells
assert rows[0] == HEAD and {n: len(r) for n, r in enumerate(rows, 1) if len(r) != 4} == SHORT and not any(c.strip() for r in rows for c in r[4:])
assert all(c == c.strip() for r in rows for c in r)

lines, others, wordings = [], [], {}
for row, r in enumerate(rows, 1):
    number, amount, name, source = ((r[k] if k < len(r) else '') for k in range(4))
    if row == 1:
        others.append({'sheet': SHEET, 'row': row, 'text': ' | '.join(HEAD), 'why': WHY[row], 'names': False, 'amount': None})
        continue
    # Every row below the headings has a part number, a whole number and a description, whether it is a line or not.
    assert re.fullmatch(r'#\d{3}-\d{3}', number) and re.fullmatch(r'\d+', amount) and re.search('[A-Za-z]{3}', name), (row, r)
    assert (amount == '0') == (row in WHY) and (row in WHY or int(amount) == NOT_ONE.get(row, 1)), (row, amount)
    tail = re.search(r'(?: -)? 3D ?PRINT$', name)
    assert bool(tail) == (row in PRINTED) and (not tail or tail[0] == BARE_TAIL.get(row, ' - 3DPRINT')), (row, name)
    assert bool(source) == (row >= 32) and (not source or 'https://www.' in source or 'https://store.' in source), (row, source)
    name, bare = flat(name), flat(name[:tail.start()]) if tail else None
    fine = [f'{number} {name}', f'{name} {number}'] + ([bare, f'{number} {bare}', f'{bare} {number}'] if bare else []) + ([f'{name} {source}'] if source else [])
    for w in [name, *fine]: wordings.setdefault(same(w), set()).add(row)
    if row in WHY:
        others.append({'sheet': SHEET, 'row': row, 'text': name, 'why': WHY[row], 'names': True, 'amount': amount})
    else:
        lines.append({'n': len(lines) + 1, 'sheet': SHEET, 'row': row, 'name': name, 'alsoFine': fine, 'amount': amount, 'unit': 'piece', 'kind': 'count', 'part': number})
assert sorted([l['row'] for l in lines] + [x['row'] for x in others]) == list(range(1, len(rows) + 1)) and [x['row'] for x in others] == list(WHY)
# No wording taken as right fits two rows, the five with the amount 0 among them, and no part number stands twice in any spelling.
assert all(len(v) == 1 for v in wordings.values()), [k for k, v in wordings.items() if len(v) > 1]
numbers = [r[0] for r in rows[1:]]
assert len({same(n) for n in numbers}) == len(numbers)
assert [k + 2 for k in range(1, len(numbers)) if numbers[k] < numbers[k - 1]] == [6]  # they go up row by row, but for row 6: 111-001, 112-001, 111-002, 112-002
# The file states no weight, no length to buy and no unit: the amounts are bare numbers, and no heading speaks of either.
assert not re.search(r'\b(weight|mass|unit|kg|gram|grams|qty|total|sum|tax|shipping|labou?r|hours?|optional|alternative|instead|dnp|dnf)\b', '\n'.join('\t'.join(r[:3]) for r in rows), re.I)

# The second way: the amounts straight from the raw text, as the number behind each part number, with no rows and no columns.
second = re.findall(r'#\d{3}-\d{3}\t(\d+)\t', text)
total_of = lambda ls: sum(int(l['amount']) for l in ls)
assert len(second) == len(lines) + len(WHY) - 1 and second.count('0') == len(WHY) - 1 and sum(map(int, second)) == total_of(lines)
assert sum(NOT_ONE.values()) + len(lines) - len(NOT_ONE) == total_of(lines)  # and a third: from what was read by eye
printed = [l for l in lines if l['row'] in PRINTED]
print(f'\n{len(rows)} rows, {len(lines)} lines on rows {lines[0]["row"]} to {lines[-1]["row"]}, {total_of(lines)} pieces; 3D printed: {len(printed)} lines, {total_of(printed)} pieces; bought: {len(lines) - len(printed)} lines, {total_of(lines) - total_of(printed)} pieces')
print(f'  the other way: {len(second)} numbers behind a part number, {second.count("0")} of them 0, together {sum(map(int, second))}')
print(f'  commas in the file: {text.count(",")}, on rows {[n for n, r in enumerate(rows, 1) if "," in "".join(r)]}')
for l in lines: print(f'  line {l["n"]}, row {l["row"]}: {l["part"]}, {l["name"]}: {l["amount"]}')
for x in others: print(f'  not a line, row {x["row"]}, {x["text"]!r}: {x["why"]}')

print('\nThe product:')
parts, weight, truck, aluminium, counted = D(0), D(0), D(0), D(0), []
assert len(lines) > 12
for l in lines:
    n = l['n']; l['counted'] = n <= 12
    if n > 12: continue
    kg = D(l['amount']) * n / 100
    co2 = kg * (ALUMINIUM if n % 2 else STEEL)
    parts, weight, aluminium = parts + co2, weight + kg, aluminium + (kg if n % 2 else 0)
    if n == 1: truck = kg * 500 / 1000 * TRUCK
    l['kg'], l['co2'] = str(kg), f'{co2:.7f}'
    counted.append(l)
    print(f'{n}. row {l["row"]}, {l["part"]}, {l["name"]}: {l["amount"]} x {n * 10} g, {kg} kg, {"aluminium" if n % 2 else "steel"}, {co2:.7f} kg CO2e')
a3 = GRID * D('1.5')
total, rest, left = parts + truck + a3, parts + truck, len(lines) - len(counted)
assert abs(aluminium * ALUMINIUM + (weight - aluminium) * STEEL - parts) < D('1e-20')  # added up a second time, by material
shown = lambda v, to='0.001': str(v.quantize(D(to), ROUND_HALF_UP))
print(f'A1 {parts:.6f} ({aluminium} kg aluminium, {weight - aluminium} kg steel); A2 {truck:.7f}; A3 {a3:.6f}; together {total:.6f} kg CO2e; parts with a weight {weight} kg; resting on simulated weights {rest:.6f}, {rest / total * 100:.1f}%')
different = len({same(l['part']) for l in lines})
print(f'{len(lines) + 2} inputs with the truck and the power ({different + 2} different), {len(counted) + 2} counted, {left} not; with an amount not known, none')
print(f'and N more: with carbon, parts {len(counted) - 3}; with none, parts {left - 3}; of all left out, after 5 names {left - 5}, after 4 names {left - 4}')
if len(sys.argv) > 2:
    expect = {'inputs': len(lines) + 2, 'different': different + 2, 'counted': len(counted) + 2, 'not': left, 'parts': len(counted), 'partsNot': left, 'a2': 1, 'a3': 1, 'noAmount': 0, 'noWeight': [left], 'otherUnit': 0, 'simulated': len(counted),
              'kg': shown(total), 'restingKg': shown(rest), 'restingShare': shown(rest / total * 100, '0.1')}
    json.dump({'file': os.path.abspath(sys.argv[1]), 'sha256': sha, 'product': {'sheet': SHEET}, 'lines': lines, 'notLines': others, 'expect': expect}, open(sys.argv[2], 'w'), indent=0, ensure_ascii=False)
