"""The TRI chemical list as rows for migrate-304, out of EPA's Table II (RY 2025), read with `pdftotext -raw`.

  pdftotext -raw ry2025_chemical_list_table.pdf raw.txt
  python3 -I scripts/t4/tri_list.py raw.txt > rows.sql              the chemicals and categories
  python3 -I scripts/t4/tri_list.py raw.txt members > members.sql   the chemicals EPA names inside a category

Source: https://www.epa.gov/system/files/documents/2026-06/ry2025_chemical_list_table.pdf (a US Government work)
sha256 fcb11c168ff621f368945cf41c81323ff53627b72832a9b12c34482a72c1d6c2
"""
import re, sys
L = [l.rstrip('\n').replace('\f', '') for l in open(sys.argv[1], encoding='utf-8')]
at = lambda k: next(i for i, l in enumerate(L) if l.startswith(k))
b, c, d, e = at('b. Indiv'), at('c. Chemical'), at('d. Indiv'), at('e. Indiv')
CAS = re.compile(r'^(\d{2,7}-\d{2}-\d)(?:\s+(.*))?$')
SKIP = re.compile(r'^(CASRN|De$|minimis|% Limit|II-\d|Toxics Release Inventory|Table II|Arranged|Chemical Name|Environmental|Page |Beginning with|the NDAA|\d+$)')

def section(lo, hi, limited):
    out, cur = [], None
    for l in L[lo + 1:hi]:
        l = l.strip()
        m = CAS.match(l)
        if m:
            cur = [m[1], [m[2]] if m[2] else [], None]
            out.append(cur)
            if limited and m[2]:
                t = re.match(r'^(.*?)\s+(\*|0\.11|0\.1|1\.0|1)$', m[2])
                if t: cur[1], cur[2] = [t[1]], t[2]
            continue
        if cur is None or not l: continue
        if limited and cur[2] is None and re.match(r'^(\*|0\.11|0\.1|1\.0|1)$', l): cur[2] = l; continue
        if SKIP.match(l): continue
        if limited and cur[2] is not None: continue
        if limited:
            t = re.match(r'^(.*?)\s+(\*|0\.11|0\.1|1\.0|1)$', l)
            if t: cur[1].append(t[1]); cur[2] = t[2]; continue
        cur[1].append(l)
    return out

def join(parts):
    s = ''
    for p in parts: s = p if not s else (s + p if s.endswith('-') and not s.endswith(' -') else s + ' ' + p)
    return re.sub(r'\s+', ' ', s).strip()

# EPA, TRI Reporting: Advanced Concepts (RY 2025), slide 15: the special concern chemicals and their limits.
TEN = {'57-74-9', '76-44-8', '7439-97-6', '8001-35-2', '465-73-6', '1336-36-3', '191-24-2', '118-74-1', '29082-74-4', '608-93-5'}
HUNDRED = {'309-00-2', '7439-92-1', '40487-42-1', '79-94-7', '1582-09-8', '72-43-5', '1222-05-5'}
CATS = {'N150': ('0.1', 'g'), 'N458': ('10', 'lb'), 'N420': ('100', 'lb'), 'N270': ('100', 'lb'), 'N590': ('100', 'lb')}
q = lambda s: "'" + s.replace("'", "''") + "'"
rows = []
for cas, parts, limit in section(b, c, True):
    special = limit == '*'
    if special and cas not in TEN | HUNDRED: sys.exit(f'{cas} {join(parts)} is special concern with no limit named')
    if cas in TEN | HUNDRED and not (special or cas == '7439-92-1'): sys.exit(f'{cas} is on the slide but not starred ({limit})')
    made, used = ('10', '10') if cas in TEN else ('100', '100') if cas in HUNDRED else ('25000', '10000')
    rows.append((cas, join(parts), 'special_concern' if made != '25000' else 'general', made, used, 'lb'))
seen = {r[0] for r in rows}
for m in TEN | HUNDRED:
    if m not in seen: print('-- not found in section b:', m, file=sys.stderr)
for cas, parts, _ in section(e, at('f. Examples'), False):
    rows.append((cas, join(parts), 'special_concern', '100', '100', 'lb'))
i = c
while i < d:
    m = re.match(r'^(N\d{3}) (.*)$', L[i])
    if m:
        name = m[2]; j = i + 1
        while name.count('(') > name.count(')') and j < i + 12: name += ' ' + L[j].strip(); j += 1
        name = re.sub(r'\s*\((\*|[\d.]+)\)\s*$', '', re.sub(r'\s+', ' ', name)).strip()
        if m[1] == 'N171': name = 'Ethylenebisdithiocarbamic acid, salts and esters (EBDCs)'
        if m[1] == 'N583': name = 'Polychlorinated alkanes (C10 to C13)'
        lim, unit = CATS.get(m[1], (None, 'lb'))
        rows.append((m[1], name, 'special_concern' if lim else 'general', lim or '25000', lim or '10000', unit))
    i += 1
if 'members' in sys.argv:
    # Barium sulfate is named only as the one barium compound left out.
    out, cur = [], None
    for l in L[c:d]:
        m = re.match(r'^(N\d{3}) ', l)
        if m: cur = m[1]; continue
        out += [(x, cur) for x in re.findall(r'\b0*(\d{2,7}-\d{2}-\d)\b', l) if x != '7727-43-7' and (x, cur) not in out]
    print('members', len(out), file=sys.stderr)
    print(',\n'.join(f"  ({q(x)}, {q(n)})" for x, n in out))
    sys.exit()
dup = {r[0] for r in rows if sum(x[0] == r[0] for x in rows) > 1}
print('rows', len(rows), 'dups', dup, 'no name', [r[0] for r in rows if not r[1]], 'long', max(len(r[1]) for r in rows), file=sys.stderr)
print(',\n'.join(f"  ({q(a)}, {q(n)}, {q(k)}, {mm}, {u}, {q(un)})" for a, n, k, mm, u, un in rows))
