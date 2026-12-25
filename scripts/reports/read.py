#!/usr/bin/env python3
"""
Reads an exported report back and checks every figure in it (R11). It imports nothing of the app.

  python3 -I scripts/reports/read.py KIND FILE_BASE ANSWER.json HAND.json

KIND is quality, iso14067 or epd. FILE_BASE.html and FILE_BASE.pdf are the two exported files. ANSWER.json is what the
product's own page is given ({page, en}); HAND.json is what scripts/reports/hand.py worked from the records.
First read: the file against the product page. Second read: the file against the hand figures. Also: the PDF says word for
word what the web page says, and the mark is on every page.
"""
import json, re, subprocess, sys, unicodedata
from decimal import Decimal as D, ROUND_HALF_UP
from html.parser import HTMLParser

kind, base, answer, hand = sys.argv[1], sys.argv[2], *(json.load(open(p), parse_float=D) for p in sys.argv[3:5])
page, en = answer['page'], answer['en']['view']
res, product = page['answer']['saved'], page['product']


class Read(HTMLParser):
    def __init__(self):
        super().__init__()
        self.rows, self.cell, self.text, self.skip, self.stats, self.tag, self.kv, self.key = [], None, [], 0, [], '', {}, None

    def handle_starttag(self, tag, a):
        if tag in ('style', 'title', 'script'): self.skip += 1
        if tag == 'tr': self.rows.append([])
        if tag in ('td', 'th', 'dt', 'dd'): self.cell = []

    def handle_endtag(self, tag):
        if tag in ('style', 'title', 'script'): self.skip -= 1
        if tag in ('td', 'th') and self.cell is not None: self.rows[-1].append(''.join(self.cell)); self.cell = None
        if tag == 'dt': self.key = ''.join(self.cell); self.cell = None
        if tag == 'dd': self.kv[self.key] = ''.join(self.cell); self.cell = None

    def handle_data(self, d):
        if self.skip: return
        self.text.append(d)
        if self.cell is not None: self.cell.append(d)


r = Read()
r.feed(open(base + '.html', encoding='utf8').read())
text = ' '.join(' '.join(r.text).split())
checked, wrong = [0, 0], []


def same(read, what, got, want):
    checked[read - 1] += 1
    if got != want:
        wrong.append(f'read {read}: {what}: the file says {got!r}, it should say {want!r}')


def sig(v):
    v = D(str(v))
    if v == 0: return '0'
    e = v.adjusted()
    q = v.quantize(D(1).scaleb(e - 3), ROUND_HALF_UP)
    if q.adjusted() > e: q = q.quantize(D(1).scaleb(e - 2))
    if abs(v) >= D('0.001') and abs(v) < 1000000: return format(q.normalize(), 'f')
    m = q.scaleb(-q.adjusted())
    return f"{m.quantize(D('0.001'))}e{'+' if q.adjusted() >= 0 else '-'}{abs(q.adjusted())}"


def fixed(v, n): return f"{D(str(v)).quantize(D(1).scaleb(-n), ROUND_HALF_UP):,}"
def pct(v): return format(D(str(v)).quantize(D('0.1'), ROUND_HALF_UP).normalize(), 'f')
def share_said(): return f"{format(D(str(hand['shareNotCounted']['percent'])).quantize(D('0.01'), ROUND_HALF_UP).normalize(), 'f')}%, estimated by {hand['shareNotCounted']['by']}" if hand['shareNotCounted'] else 'cannot be worked out'
def share_of(kg):
    p = D(str(kg)) / D(str(hand['kg'])) * 100
    return 'under 0.1' if abs(p) < D('0.1') else pct(p)

def rows(n, head): return [x for x in r.rows if len(x) == n and x[0] != head]


if kind == 'epd':
    codes = {'GWP-total': 'gwp', 'GWP-fossil': 'gwp_fossil', 'GWP-biogenic': 'gwp_biogenic', 'GWP-luluc': 'gwp_luluc', 'ODP': 'odp', 'AP': 'acid', 'EP-freshwater': 'eutro_fresh', 'EP-marine': 'eutro_marine',
             'EP-terrestrial': 'eutro_land', 'POCP': 'smog', 'ADP-minerals&metals': 'mineral', 'ADP-fossil': 'fossil', 'WDP': 'water', 'PM': 'pm', 'IRP': 'ir', 'ETP-fw': 'ecotox', 'HTP-c': None, 'HTP-nc': 'hh_noncancer', 'SQP': 'land',
             **{c: None for c in 'PERE PERM PERT PENRE PENRM PENRT SM RSF NRSF FW HWD NHWD RWD CRU MFR MER EEE EET Product Packaging'.split()}}
    own = {c['code']: c['value'] for c in en['categories']}
    table = {x[0]: x for x in rows(7, 'Indicator')}
    same(1, 'the 39 indicators', sorted(table), sorted(codes))
    for code, mine in codes.items():
        x = table[code]
        same(1, f'{code}, together', x[6], 'not declared' if own.get(mine) is None else sig(own[mine]))
        h = hand['en15804'].get(mine) or {}
        for n, m in enumerate(('A1', 'A2', 'A3')):
            same(2, f'{code}, {m}', x[3 + n], sig(h[m]) if m in h else 'not declared')
        same(2, f'{code}, together', x[6], sig(h['A1-A3']) if h else 'not declared')
    stages = {x[0]: x for x in rows(3, 'Stage')}
    same(1, 'the 17 stages', len(stages), 17)
    has = [m for m in ('A1', 'A2', 'A3') if any(l['module'] == m and l['ds'] for l in hand['lines'])]
    same(2, 'the stages declared', [m for m in ('A1', 'A2', 'A3') if stages[m][2].startswith('Declared')], has)
    same(2, 'the stages added up', f"The total is {' + '.join(has)}, the" in text, True)
    same(2, 'what one weighs', ('not known' if hand['noWeight'] else f"weighing {fixed(hand['mass'], 3)} kg") in r.kv['Declared unit'], True)
    same(2, 'how many are not counted', (re.match(r'\d+', r.kv['Not counted']) or ['0'])[0], str(len(hand['notCounted'])))
    if hand['notCounted']: same(2, 'the share not counted', share_said() in r.kv['Not counted'], True)
    if D(str(hand['enLeftOut']['kg'])): same(2, 'carbon with no result by this method', sig(hand['enLeftOut']['kg']) + ' kg CO2e' in r.kv.get('Carbon figure only', ''), True)

if kind == 'iso14067':
    items = {x[0]: x[1] for x in rows(3, 'Item') if re.search(r'GHG Protocol|PEF Annex|PACT 3', x[2])}
    total = items['The footprint for one unit']
    for n, kg in ((1, res['kg']), (2, hand['kg'])):
        same(n, 'the total', re.match(r'[-\d,.]+', total)[0], fixed(kg, 3))
        # The app rounds each line to 8 decimals, so the last digits can differ from the hand figure by less than a milligram.
        kept = D(re.search(r'With every digit kept: ([-\d.]+?) kg', total)[1])
        same(n, 'the total, every digit', kept if n == 1 else abs(kept - D(str(kg))) < D('0.000001'), D(str(kg)) if n == 1 else True)
    st = {x[0]: x for x in rows(3, 'Stage')}
    by = {'A1': 'Materials and parts', 'A2': 'Bringing them in', 'A3': 'Making it'}
    for m, words in by.items():
        kg = sum((D(str(l['kg'])) for l in hand['lines'] if l['module'] == m and l['kg'] is not None), D(0))
        has = any(l['module'] == m and l['kg'] is not None and D(str(l['kg'])) for l in hand['lines'])
        same(2, words, st[words][1:], [fixed(kg, 3), pct(kg / D(str(hand['kg'])) * 100)] if has else ['nothing on record', ''])
    listed = sorted((x[3] for x in rows(5, 'Input')))
    same(2, 'every input counted, one by one', listed, sorted(sig(l['kg']) for l in hand['lines'] if l['kg'] is not None and D(str(l['kg']))))
    for code, item in (('gwp_fossil', 'Fossil carbon on its own'), ('gwp_biogenic', 'Carbon from plants on its own: given off and taken up')):
        v = next(c['value'] for c in en['categories'] if c['code'] == code)
        same(1, item, sig(v) + ' kg CO2e' in items[item] if v is not None else 'Not stated' in items[item], True)
        h = hand['en15804'].get(code)
        same(2, item, sig(h['A1-A3']) + ' kg CO2e' in items[item] if h else 'Not stated' in items[item], True)
    if hand['notCounted']:
        same(2, 'how many are not counted', f"{len(hand['notCounted'])} input" in items['The cut-off rule and how much falls under it'], True)
        same(2, 'the share not counted', share_said() in items['The cut-off rule and how much falls under it'], True)
        names = [l['label'].split(' / ')[-1] for l in hand['notCounted']]
        listed = ' '.join(x[0] for x in rows(2, 'Input'))
        same(2, 'each input left out is named', [n for n in names if n not in listed], [])
    f = page['quality']['figures']
    same(1, 'how good the data are', all(f"{w} {f[k]['score']}" in items['How good the data are'] for k, w in (('technology', 'technology'), ('place', 'place'), ('time', 'time'))), True)
    same(2, 'what one weighs', ('not known' if hand['noWeight'] else f"weighing {fixed(hand['mass'], 3)} kg") in items['How much product makes up that unit'], True)
    same(2, 'how many steps', re.match(r'\d+', items['The steps and inputs counted'])[0], str(hand['operations']))
    same(1, 'every item is there', len(items), 43)

if kind in ('quality', 'iso14067'):
    for k in ('technology', 'place', 'time'):
        want = fixed(hand['dqr'][k]['score'], 2)
        same(2, f'the {k} figure', f'{k} {want}' in text, True)
if kind == 'quality':
    table = rows(5, 'Input')
    same(1, 'each input rated', [(x[1], *(c.split('.')[0] for c in x[2:])) for x in table], [(q['share'], *(str(q['ratings'][k]['score']) if q['ratings'][k]['score'] else 'Not rated' for k in ('technology', 'place', 'time'))) for q in page['quality']['rows']])
    same(2, "each input's share", sorted(x[1] for x in table), sorted(share_of(l['kg']) for l in hand['grouped']))

if kind != 'quality': same(1, 'nothing about money, as it may go outside', '$' in text, False)
pdf = subprocess.run(['pdftotext', '-raw', base + '.pdf', '-'], capture_output=True, text=True).stdout.split('\f')[:-1]
mark = {'epd': 'Draft, not verified.', 'iso14067': 'Not certified, not verified.', 'quality': 'Not verified.'}[kind]
for n, t in enumerate(pdf):
    same(1, f'the mark on page {n + 1}', mark in t and (kind != 'epd' or t.count('Draft, not verified') >= 2), True)
# A letter the typeface has no shape for prints as its plain form (a full-width 2 as 2), so both sides are read in plain form.
bare = lambda s: re.sub(r'[\s\u00ad]+', '', unicodedata.normalize('NFKC', s))
body = bare(' '.join(pdf))
missing = [c for x in r.rows for c in x if c and bare(c) not in body and bare(c).upper() not in body]
same(1, 'every cell of the web page is in the PDF', missing, [])
print(f"{kind}: first read, {checked[0]} checks; second read, {checked[1]} checks; wrong: {len(wrong)}")
for w in wrong: print('  ' + w)
sys.exit(1 if wrong else 0)
