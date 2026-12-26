#!/usr/bin/env python3
"""
Reads an exported report back and checks every figure in it (R11). It imports nothing of the app.

  python3 -I scripts/reports/read.py KIND FILE_BASE ANSWER.json HAND.json

KIND is quality, iso14067 or epd. FILE_BASE.html and FILE_BASE.pdf are the two exported files. ANSWER.json is what the
product's own page is given ({page, en}); HAND.json is what scripts/reports/hand.py worked from the records.
First read: the file against the product page. Second read: the file against the hand figures. Also: the PDF says word for
word what the web page says, and the mark is on every page.

Every count written in a sentence is read too ("30 inputs", "14 of 43", "and 26 more"). Each is worked again from the inputs
the product's page lists: the names a sentence gives and its "and N more" must come to all of them, two inputs with one name
being two. A count this script has no check for is reported as wrong, never passed over.
"""
import json, re, subprocess, sys, unicodedata
from collections import Counter
from datetime import date, datetime
from decimal import Decimal as D, ROUND_HALF_UP
from html.parser import HTMLParser

kind, base, answer, hand = sys.argv[1], sys.argv[2], *(json.load(open(p), parse_float=D) for p in sys.argv[3:5])
page, en = answer['page'], answer['en']['view']
res, product = page['answer']['saved'], page['product']


class Read(HTMLParser):
    def __init__(self):
        super().__init__()
        self.rows, self.tables, self.cell, self.text, self.skip, self.stats, self.tag, self.kv, self.key = [], [], None, [], 0, [], '', {}, None

    def handle_starttag(self, tag, a):
        if tag in ('style', 'title', 'script'): self.skip += 1
        if tag == 'table': self.tables.append([])
        if tag == 'tr': self.rows.append([]); self.tables[-1].append(self.rows[-1])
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
def kilos(v): return 'under 0.001' if 0 < D(str(v)) < D('0.0005') else fixed(v, 3)
def share_said(): return f"{format(D(str(hand['shareNotCounted']['percent'])).quantize(D('0.01'), ROUND_HALF_UP).normalize(), 'f')}%, estimated by {hand['shareNotCounted']['by']}" if hand['shareNotCounted'] else 'cannot be worked out'
def share_of(kg):
    p = D(str(kg)) / D(str(hand['kg'])) * 100
    return 'under 0.1' if abs(p) < D('0.1') else pct(p)

def rows(n, head): return [x for x in r.rows if len(x) == n and x[0] != head]
def table_of(*head): return [x for t in r.tables if t and [c.lower() for c in t[0]] == [h.lower() for h in head] for x in t[1:]]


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
    st = {x[0]: x for x in rows(3, 'Stage')}
    by = {'A1': 'Materials and parts', 'A2': 'Bringing them in', 'A3': 'Making it'}
    for m, words in by.items():
        kg = sum((D(str(l['kg'])) for l in hand['lines'] if l['module'] == m and l['kg'] is not None), D(0))
        has = any(l['module'] == m and l['kg'] is not None and D(str(l['kg'])) for l in hand['lines'])
        lost = any(l['module'] == m and l['kg'] is None for l in hand['lines'])
        same(2, words, st[words][1:], [kilos(kg), share_of(kg)] if has else ['not known' if lost else 'nothing on record', ''])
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

# ── Every count in a sentence, against the inputs the product's own page lists ──────────────────────────────────────────
def flat(s): return ' '.join(str(s).split())


def walk(r, path=(), scale=D(1)):
    """Each input of the page's answer, made parts opened: a step's time and what a by-product carries off are no inputs."""
    for o in r['operations']:
        kept = D(str(o['coProducts']['kept'])) if o.get('coProducts') else D(1)
        for i in o['inputs']:
            if i['kind'] == 'time' or i.get('coProduct'): continue
            if i.get('made') and i.get('madeQuantity') is not None: yield from walk(i['made'], path + (i['label'],), scale * D(str(i['madeQuantity'])) * kept)
            else: yield i, path, scale * kept
    for i in r['unallocated']:
        if i['kind'] != 'time': yield i, path, scale


items_ = page['model']['items']
library = {x['id']: x for x in page['library']} if isinstance(page.get('library'), list) else {}
SITE = "the share of the site's bills"
WASTE = 'waste from the operations'
KINDS = {'material': 'materials and parts', 'part': 'materials and parts', 'made': 'materials and parts', 'consumable': 'consumables', 'packaging': 'packaging', 'energy': 'energy', 'labour': 'labour', 'charge': 'other charges'}


only = {flat(x['label'] if isinstance(x, dict) else x) for x in en['leftOut']}


class Line:
    def __init__(self, i, path, scale):
        site = i['itemId'] == 'site-energy'
        it = items_.get(i['itemId']) or library.get(i['itemId']) or {}
        self.item, self.label, self.name = i['itemId'], SITE if site else flat(i['label']), SITE if site else flat(it.get('name') or i['label'])
        self.under = ' > '.join(flat(x) for x in path)
        self.full = f'{self.label} (in {self.under})' if self.under else self.label
        self.leg = i.get('carries') is not None or i['unit'].replace(' ', '') in ('tkm', 't*km')
        category = it.get('category') or 'part'
        self.kind = "the site's energy bills, shared by units made" if site else 'transport' if self.leg else WASTE if i['itemId'].startswith('waste-stream-') else 'rates' if i['kind'] == 'rate' else KINDS[category]
        self.stage = 'A3' if site else 'A2' if self.leg else 'A3' if category in ('energy', 'consumable', 'packaging') else 'A1'
        self.kg = None if i['kg'] is None else D(str(i['kg'])) * scale
        self.why = '; '.join(x for x in i['notCounted'] if not re.match(r'no price for |cost: ', x))
        self.amount = None if i['quantity'] is None or site else D(str(i['quantity'])) * scale
        self.unit, self.mass, self.component = i['unit'], i.get('massKg'), i['kind'] == 'component'
        self.simulated = ((i.get('weight') or {}).get('source') or {}).get('kind') == 'simulated'
        # By EN 15804+A2 an input has results or a carbon figure only: the page lists the second kind.
        self.carries, self.dataset = i.get('carries'), i['itemId'] != 'site-energy' and self.label not in only and self.name not in only


every = [Line(*x) for x in walk(res)]
inputs = [l for l in every if l.kind not in ('labour', 'other charges', 'rates')]   # what carries no carbon by nature is a cost only
counted, left = [l for l in inputs if l.kg is not None and l.kg], [l for l in inputs if l.kg is None]
spans = []                                                                          # what a check has read, so nothing is passed over


def said(what, pattern, want, least=1):
    """Every place the sentence stands: its figures, as written, are what the page's inputs come to."""
    found = [m for m in re.finditer(pattern, text)]
    spans.extend(m.span() for m in found)
    if len(found) < least: same(1, f'{what}: the sentence is there', len(found), least)
    want = tuple(f'{x:,}' if isinstance(x, int) else x for x in (want if isinstance(want, tuple) else (want,)))
    for m in found: same(1, what, m.groups(), want)


def plural(n, one, many=None): return f'{n:,} {one if n == 1 else many or one + "s"}'


def listing(what, at, pool, total):
    """
    A list of names from `at` on ("A; B, 2 inputs; and 26 more"). Every name is one of the pool's, and the names and the
    "more" come to `total`. Without a "more" every name of the pool is there. Gives back where the list ends.
    """
    start, names, seen, more, full = at, 0, [], None, Counter(pool)
    while True:
        name = max((n for n in full if text.startswith(n, at)), key=len, default=None)
        if name is None:
            wrong.append(f'read 1: {what}: a name the product page does not have, at {text[at:at + 60]!r}')
            checked[0] += 1
            break
        at += len(name)
        k = re.match(r', (\d[\d,]*) inputs(?=[;).,]| and )', text[at:])
        if k:
            same(1, f'{what}: how many inputs are called {name!r}', k[1], f'{full[name]:,}')
            at += k.end()
        names += int(k[1].replace(',', '')) if k else 1
        seen.append(name)
        m = re.match(r'(?:;|,)? and (\d[\d,]*) more\b', text[at:])
        if m:
            more = int(m[1].replace(',', ''))
            at += m.end()
            break
        n = re.match(r'[;,] ', text[at:])
        if not n or not any(text.startswith(x, at + 2) for x in full): break
        at += 2
    spans.append((start, at))
    if more is None and len(seen) == len(set(seen)):
        same(1, f'{what}: every name is given', sorted(set(seen)), sorted(full))
    else:
        checked[0] += 1
        if names + (more or 0) != total:
            wrong.append(f"read 1: {what}: {names} named and {more or 0} more make {names + (more or 0)}; the product page has {total}, so it should say {total - names} more"
                         + (f" (it counts {len(full)} different names)" if names + (more or 0) == len(full) else ''))
    return at


def boundary():
    """The sentence on where the count starts and stops, which the ISO report and the EPD draft share."""
    # What is not on record is said to be so, and nothing the app can count is said to be what it cannot.
    held = {l.kind for l in every} | ({'energy'} if any(l.kind.startswith("the site's energy") for l in every) else set())
    absent = [w for k, w in (('transport', 'transport of the inputs to the plant'), (WASTE, WASTE), ('consumables', 'consumables'), ('packaging', 'packaging'), ('energy', 'energy')) if k not in held]
    same(1, 'what is not in the recipe', re.findall(r'Not in the recipe, so not in this figure: ([^.(]*?)(?: \(|\.)', text), [', '.join(absent)] if absent else [])
    same(1, 'nothing is said not to be modelled', re.findall(r'[Nn]ot (?:modelled|worked out) by LCAPIX', text), [])
    for lead, of, by in (('In the recipe, with their carbon: ', [l for l in every if l.kg is not None and l in inputs], 'name'), ('In the recipe, with no carbon counted yet (see the cut-off): ', left, 'label')):
        starts = [m.end() for m in re.finditer(re.escape(lead), text)]
        kinds = {l.kind for l in of}
        same(1, f'{lead.strip()} is said', len(starts), 1 if kinds else 0)
        for at in starts:
            met = []
            while True:
                kind = next((k for k in set(KINDS.values()) | {'transport', WASTE, "the site's energy bills, shared by units made"} if text.startswith(k + ' (', at)), None)
                if not kind: break
                met.append(kind)
                here = [l for l in of if l.kind == kind]
                at = listing(f'{lead.strip()} {kind}', at + len(kind) + 2, [getattr(l, by) for l in here], len(here))
                if text[at:at + 3] != '), ': break
                at += 3
            same(1, f'{lead.strip()} the kinds of input', sorted(met), sorted(kinds))


def unread():
    """A figure beside a word that counts things, which no check above has read, is said to be wrong: nothing is passed over."""
    words = r'(?:(?:different|counted|uncounted|earlier|other|transport|data quality|carbon) )?(?:more|inputs?|parts?|items?|steps?|stages?|versions?|legs?|changes?|scores?|names?|lines?|records?|files?|suppliers?|products?|indicators?|emissions|factors?|datasets?|materials?|days?|sources?|others?|weights?|pieces?)\b'
    known = {n for l in every for n in (l.label, l.name)} | {flat(v['note']) for v in page['versions'] if v.get('note')} | {flat(product['name'])}
    known |= {flat(f['source']['label']) for it in items_.values() for f in it.get('factors', []) if f.get('source')}
    for n in known:
        for m in re.finditer(re.escape(n), text): spans.append(m.span())
    for m in re.finditer(r'(?<![\w.,:/+-])\d[\d,]*(?: of (?:the )?\d[\d,]*)? (?:' + words + r'|not\b|with (?:no|a)\b|of (?:the )?\d)|\b[Nn]one of the \d+', text):
        if not any(a <= m.start() and m.end() <= b for a, b in spans):
            checked[0] += 1
            wrong.append(f'read 1: a count no check reads: {text[max(0, m.start() - 40):m.end() + 30]!r}')


n, m_ = len(counted), len(left)
unweighed = [l for l in every if l.component and not l.leg and l.mass is None]
no_amount = [l for l in unweighed if l.amount is None]
one_weight = [l for l in unweighed if l.amount is not None and (items_.get(l.item) or library.get(l.item) or {}).get('weightKg') is not None]
no_weight = [l for l in unweighed if l.amount is not None and l not in one_weight]


def reasons(lines):
    """Why inputs are not counted, as the EPD draft says it: "3 with no factor", or each reason with its own number."""
    none, load, factor = sum(l.why.startswith('quantity not known') for l in lines), sum(l.why.startswith('tonne-km not worked out') for l in lines), sum(l.why == '' or re.match(r'no (?:carbon )?factor\b', l.why) is not None for l in lines)
    return ', '.join(f'{c:,} {w}' for c, w in ((factor, 'with no factor'), (none, 'with no amount on record'), (len(lines) - none - load - factor, f"with an amount {'its factor' if len(lines) - none - load - factor == 1 else 'their factors'} cannot use"), (load, 'carrying a load whose weight is not known')) if c)


only_factor = lambda lines: reasons(lines) == f'{len(lines):,} with no factor'
if kind in ('iso14067', 'epd'):
    boundary()
    ha = [f"{plural(len(ls), 'part')} ha{'s' if len(ls) == 1 else 've'} {what}" for ls, what in ((no_weight, 'no weight on record'), (no_amount, 'no amount on record'), (one_weight, 'a weight for one and an amount in another unit')) if ls]
    if unweighed: said('parts with no weight, and with no amount', r'What it weighs is not known: ((?:(?:, and |, )?\d[\d,]* parts? ha(?:s|ve) (?:no (?:weight|amount) on record|a weight for one and an amount in another unit))+)', ', and '.join(ha) if len(ha) < 3 else ', '.join(ha[:-1]) + ', and ' + ha[-1])
    said('the version', r'(?:from version|Version) (\d+)(?: of the product)?, saved on', page['versions'][-1]['version'])
sims = [l for l in every if l.simulated]
if sims:
    kg = sum((l.kg for l in counted if l.simulated or (l.carries and l.carries in {x.item for x in sims})), D(0))
    all_ = D(str(res['kg']))
    said('the carbon that rests on what is simulated', r'the lines resting on them carry ([\d.]+) of the ([\d.]+) kg CO2e \(([\d.]+)%\)', (f"{kg.quantize(D('0.001'), ROUND_HALF_UP)}", f"{all_.quantize(D('0.001'), ROUND_HALF_UP)}", f"{(kg / all_ * 100).quantize(D('0.1'), ROUND_HALF_UP)}"))
    first = text.find('SIMULATED, not from'), text.find('A figure resting on them')
    # One weight for one part, said once; a part whose lines have different names is said with all of them.
    sentence, names = text[first[0]:first[1]], {}
    for l in sims: names.setdefault(l.item, []).append(l.full)
    each = [f'the weight of {n[0]}' + (f" (also listed as {'; '.join(n[1:])})" if n[1:] else '') for n in (list(dict.fromkeys(x)) for x in names.values())]
    same(1, 'every simulated weight is named', [x for x in each if x not in sentence], [])
    same(1, 'and each of them once', len(re.findall(r'\bthe weight of ', sentence)), len(each))

if kind == 'iso14067':
    says = {k: flat(v) for k, v in items.items()}
    stated = [k for k, v in says.items() if not v.startswith('Not stated')]
    said('items stated', r'(\d+ of \d+) items stated', f'{len(stated)} of {len(says)}')
    same(1, 'the items it cannot state', sorted(x[0] for x in table_of('Item', 'Why not')), sorted(set(says) - set(stated)))
    if left:
        said('inputs with no carbon figure, at the top', r'how much is not counted: (\d[\d,]* inputs? ha(?:s|ve)) no carbon figure|not counted: (\d[\d,]* inputs?) with no carbon figure', (f"{plural(m_, 'input')} ha{'s' if m_ == 1 else 've'}", None) if 'how much is not counted:' in text else (None, plural(m_, 'input')))
        said('inputs left out, at the cut-off', r'(\d[\d,]* inputs?) could not be counted', plural(m_, 'input'))
        said('inputs left out, at the limits', r'(\d[\d,]* inputs?) not counted, so the true figure', plural(m_, 'input'))
        lead = re.search(r'(\d[\d,]* inputs?) with no carbon counted, and why: ', text)
        said('inputs left out, with why', r'(\d[\d,]* inputs?) with no carbon counted, and why: ', plural(m_, 'input'))
        if lead: listing('What is left out and why', lead.end(), [f'{l.label} ({l.why})' for l in left], m_)
    said('different inputs', r'Made of (\d[\d,]* different inputs?)', plural(len({l.item for l in inputs}), 'different input'))
    said('inputs counted', r'(\d[\d,]* steps?) and (\d[\d,]* counted inputs?), listed at the end', (plural(int(hand['operations']), 'step'), plural(n, 'counted input')))
    for code, words in (('A1', 'Materials and parts'), ('A2', 'Bringing them in'), ('A3', 'Making it')):
        yes, no = sum(l.stage == code for l in counted), sum(l.stage == code for l in left)
        want = f"{plural(yes, 'input')} counted" + (f', {no:,} not' if no else '') if yes or no else 'nothing on record'
        said(f'{words}: inputs in the stage', words + r' \([^)]*\): (\d[\d,]* inputs? counted(?:, \d[\d,]* not)?|nothing on record)', want)
    if len(page['versions']) > 1: 
        before = len(page['versions']) - 1
        said('earlier versions', r'(\d+ earlier versions?)(, of which the last four)?: version', (plural(before, 'earlier version'), ', of which the last four' if before > 4 else None))
        same(1, 'earlier versions described', len(re.findall(r'(?:: |; )version \d+, \d{4}-\d\d-\d\d', text[re.search(r'\d+ earlier versions?', text).start():text.index('The method is the one named in this report.')])), min(before, 4))
    legs = sum(l.leg for l in every)
    if legs > 1: said('transport legs', r'None of the (\d+) transport legs on record|kg CO2e, in the total: ()', legs, 0)
    said("makers' own figures", r"Makers' own figures: (\d+ inputs?)\.", plural(sum(1 for i, *_ in walk(res) if (i.get('factor') or {}).get('rule') == 'supplier' and i['kg']), 'input'), 0)
    said('stand-ins', r'a stand-in \((\d+ inputs?) here\)', plural(sum(1 for i, *_ in walk(res) if (i.get('factor') or {}).get('rule') == 'proxy' and i['kg']), 'input'), 0)
    tried = sum(1 for x in ((answer.get('after') or {}).get('scenarios') or {}).get('columns', []) if x.get('carbon') is not None)
    said('changes tried', r'Tried with (\d+ changes?):', plural(tried, 'change'), 0)
    said('scores a person changed', r'A person changed (\d+ data quality scores?):', plural(page['quality']['changed'], 'data quality score'), 0)
    piece = lambda l: '' if l.amount is None else f"{sig(l.amount)} {l.unit + 's' if l.unit in ('piece', 'pack') and sig(l.amount) != '1' else l.unit}"
    table = table_of('Input', 'Stage', 'Amount', 'kg CO2e', 'Source of the carbon figure')
    same(1, 'every input counted, with its amount', sorted((flat(x[0]).lower(), flat(x[2])) for x in table), sorted((l.full.lower(), piece(l)) for l in counted))
    same(1, 'every input not counted, with why', sorted((flat(x[0]), flat(x[1])) for x in table_of('Input', 'Why')), sorted((l.full, flat(l.why)) for l in left))
    spans.extend(m.span() for l in counted for m in re.finditer(re.escape(piece(l)), text) if piece(l))
    main = '; '.join(f"{flat(q['label'])}, {q['share']}%" for q in page['quality']['rows'][:3])
    same(1, 'what matters most', says['What matters most'].startswith(main + ' of the carbon counted.'), True)

if kind == 'epd':
    table = {x[0]: x for x in rows(7, 'Indicator')}
    has = [m for m in ('A1', 'A2', 'A3') if any(l.stage == m and l.dataset for l in counted)]
    said('stages declared', r'(\d+) of 17 stages declared: ((?:A\d(?:, )?)+)', (len(has), ', '.join(has)))
    said('indicators declared', r'(\d+ of \d+) indicators declared', f"{sum(x[6] != 'not declared' for x in table.values())} of {len(table)}")
    said('emissions with no factor', r'(\d[\d,]*) of the (\d[\d,]*) emissions and resources', (int(en['inNone']), int(en['emissions'])))
    without = [c for m in re.finditer(r'Not declared, as [^:]*: ([^.]*)\.', text) for c in m[1].split(', ')]
    same(1, 'each indicator not declared is named with why', sorted(without), sorted(k for k, x in table.items() if x[6] == 'not declared'))
    for x in rows(3, 'Stage'):
        if x[0] not in has: continue
        gone = [l for l in left if l.stage == x[0]]
        yes, no, only = sum(l.stage == x[0] and bool(l.dataset) for l in counted), len(gone), sum(l.stage == x[0] and not l.dataset for l in counted)
        same(1, f'{x[0]}: inputs in the stage', flat(x[2]), f"Declared. {plural(yes, 'input')} counted" + ('' if not no else f', {no:,} with no factor' if only_factor(gone) else f', {no:,} not counted ({reasons(gone)})') + (f', {only:,} with a carbon figure only' if only else '') + '.')
        at = text.find(flat(x[2]))
        while at >= 0:
            spans.append((at, at + len(flat(x[2]))))
            at = text.find(flat(x[2]), at + 1)
    if left:
        want = f"{plural(m_, 'input')} ha{'s' if m_ == 1 else 've'} no factor" if only_factor(left) else f"{plural(m_, 'input')} {'is' if m_ == 1 else 'are'} not counted ({reasons(left)})"
        said('inputs not counted, with why', r'(\d[\d,]* inputs? (?:ha(?:s|ve) no factor|(?:is|are) not counted \([^)]*\))): ', want)
        lead = re.search(r'\d[\d,]* inputs? (?:ha(?:s|ve) no factor|(?:is|are) not counted \([^)]*\)): ', text)
        if lead: listing('Not counted', lead.end(), [l.full for l in left], m_)

if kind == 'quality':
    table = rows(5, 'Input')
    same(1, 'each input rated is named', [flat(x[0]).startswith(flat(q['label']) + '.') for x, q in zip(table, page['quality']['rows'])], [True] * len(page['quality']['rows']))
    same(1, 'each input not rated, with why', [(flat(x[0]), flat(x[1])) for x in table_of('Input', 'Why')], [(flat(x['label']), flat(x['why'])) for x in page['quality']['without']])
    said('scores a person changed', r'A person changed (\d+ scores?);', plural(page['quality']['changed'], 'score'), 0)
    for m in re.finditer(r"Its data are for (\d{4}), (\d[\d,]*) days before the footprint's last day, (\w{3} \d+, \d{4})", text):
        spans.append(m.span())
        same(1, 'days between the data and the footprint', m[2], f"{(datetime.strptime(m[3], '%b %d, %Y').date() - date(int(m[1]), 12, 31)).days:,}")
unread()

if kind != 'quality': same(1, 'nothing about money, as it may go outside', '$' in text, False)
same(1, 'a missing price is not given as why carbon is missing', 'no price for' in text, False)
same(1, 'a by-product is not named as something in the recipe', 'Carried by' in text, False)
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
