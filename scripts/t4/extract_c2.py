"""C2: pick 20 + 20 real NC and VA sites and cut their 2023 manifests and Biennial Report rows out of EPA's public
RCRAInfo extract. Run with `python3 -I`: the files are downloads and are only read, never imported.

  python3 -I scripts/t4/extract_c2.py <folder with the zips> <open out> <sealed out>

The rule for the sites, fixed before any comparison was looked at (docs/testing/v2-sprint/T4.md):
  state NC or VA; NAICS 31, 32 or 33 (a maker); at least one 2023 Biennial Report GM row, federal waste, shipped tons > 0;
  put in order of sha256("lcapix-t4-c2|" + EPA id); the first 20 are open, the next 20 are sealed.
Nothing about the sealed 20 is printed.
"""
import csv, hashlib, io, sys, zipfile
from concurrent.futures import ProcessPoolExecutor

csv.field_size_limit(10**8)

def rows(path, member):
    with zipfile.ZipFile(path) as z, z.open(member) as f:
        yield from csv.DictReader(io.TextIOWrapper(f, encoding='utf-8', errors='replace', newline=''))

def members(path):
    with zipfile.ZipFile(path) as z:
        return z.namelist()

def br_part(a):
    path, m = a
    return [r for r in rows(path, m) if r['STATE'] in ('NC', 'VA')]

def man_part(a):
    path, m, ids = a
    return [r for r in rows(path, m) if r['GENERATOR ID'] in ids and r['SHIPPED DATE'][:4] == '2023']

def line_part(a):
    path, m, mtn = a
    return [r for r in rows(path, m) if r['MANIFEST TRACKING NUMBER'] in mtn]

def write(path, rs):
    if not rs:
        raise SystemExit(f'nothing to write for {path}')
    with open(path, 'w', newline='') as f:
        w = csv.DictWriter(f, fieldnames=list(rs[0]))
        w.writeheader(); w.writerows(rs)

if __name__ == '__main__':
    src, open_out, sealed_out = sys.argv[1:4]
    br, em, wl = f'{src}/BR_REPORTING_2023.zip', f'{src}/EM_MANIFEST.zip', f'{src}/EM_WASTE_LINE.zip'
    with ProcessPoolExecutor() as ex:
        b = [r for p in ex.map(br_part, [(br, m) for m in members(br)]) for r in p]
        ok = {r['HANDLER ID'] for r in b if r['BR FORM'] == 'GM' and r['PRIMARY NAICS'][:2] in ('31', '32', '33')
              and r['FEDERAL WASTE'] == 'Y' and float(r['SHIPPED TONS'] or 0) > 0}
        order = sorted(ok, key=lambda i: hashlib.sha256(f'lcapix-t4-c2|{i}'.encode()).hexdigest())
        print(len(ok), 'sites fit the rule')
        ids = set(order[:40])
        man = [r for p in ex.map(man_part, [(em, m, ids) for m in members(em)]) for r in p]
        mtn = {r['MANIFEST TRACKING NUMBER'] for r in man}
        lines = [r for p in ex.map(line_part, [(wl, m, mtn) for m in members(wl)]) for r in p]
    owner = {r['MANIFEST TRACKING NUMBER']: r['GENERATOR ID'] for r in man}
    for out, part in ((open_out, set(order[:20])), (sealed_out, set(order[20:40]))):
        write(f'{out}/br.csv', [r for r in b if r['HANDLER ID'] in part])
        write(f'{out}/manifests.csv', [r for r in man if r['GENERATOR ID'] in part])
        write(f'{out}/lines.csv', [r for r in lines if owner[r['MANIFEST TRACKING NUMBER']] in part])
    print('open:', *order[:20])
