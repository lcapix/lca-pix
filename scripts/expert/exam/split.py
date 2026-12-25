"""The exam's plants, split in two files that never meet until the marking.

    <python with pandas> -I scripts/expert/exam/split.py <ITAC_Database_20260830.xlsx> <plants-dir> <answers-dir>

<plants-dir>/plants.json   what the expert's side may read: an allowed list of columns of the assessment sheet, nothing else.
<answers-dir>/answers.json what the assessors recommended and what they said it saves. Only mark.py reads it, after the
                           lists are written and their sha256 is noted.
Two plants kept closed for other tests are dropped before anything else, and our own demo plant (CC0015).
"""
import json, os, random, sys
import pandas as pd

CLOSED, OURS, SEED, SIZE, FROM = ('WV0699', 'CC0028'), ('CC0015',), 20261225, 200, 2022
ALLOWED = ['ID', 'NAICS', 'EC_plant_usage', 'EC_plant_cost', 'ED_plant_usage', 'ED_plant_cost', 'E2_plant_usage', 'E2_plant_cost']
OTHER_FUEL = [f'E{i}_plant_cost' for i in range(3, 13)]

def main(book, plants_dir, answers_dir):
    if os.path.realpath(plants_dir) == os.path.realpath(answers_dir): raise SystemExit('two different folders, please')
    x = pd.ExcelFile(book)
    a, r = x.parse('ASSESS', dtype=object), x.parse('RECC', dtype=object)
    a, r = a[~a.ID.isin(CLOSED)], r[~r.ID.isin(CLOSED)]
    a, r = a[~a.ID.isin(OURS)], r[~r.ID.isin(OURS)]
    r = r.assign(FY=pd.to_numeric(r.FY, errors='coerce'))
    r = r[r.FY >= FROM]
    fy = r.groupby('ID').FY.max().astype(int)
    a = a.drop_duplicates('ID').set_index('ID', drop=False)
    pool = sorted(i for i in fy.index if i in a.index)
    drawn = list(pool); random.Random(SEED).shuffle(drawn); drawn = drawn[:SIZE]
    y2026 = [i for i in pool if fy[i] == 2026]
    text = lambda v: None if pd.isna(v) or str(v).strip() in ('', 'nan') else str(v).strip()
    def plant(i):
        row = a.loc[i]
        p = {c: text(row[c]) for c in ALLOWED}
        p['other_fuel'] = any((pd.to_numeric(row[c], errors='coerce') or 0) > 0 for c in OTHER_FUEL)
        return p
    answers = {}
    for i, g in r[r.ID.isin(set(drawn) | set(y2026))].groupby('ID'):
        saved = sum(pd.to_numeric(g[p + 'SAVED'], errors='coerce').fillna(0) for p in 'PSTQ')
        answers[i] = {'fy': int(fy[i]), 'told': [{'code': f'{float(c):.4f}', 'saved': float(s)} for c, s in zip(g.ARC2, saved)]}
    os.makedirs(plants_dir, exist_ok=True); os.makedirs(answers_dir, exist_ok=True)
    json.dump({'seed': SEED, 'drawn': [plant(i) for i in drawn], 'fy2026': [plant(i) for i in y2026]}, open(f'{plants_dir}/plants.json', 'w'))
    json.dump(answers, open(f'{answers_dir}/answers.json', 'w'))
    print(len(pool), 'plants in the pool;', len(drawn), 'drawn, of them', sum(fy[i] == 2026 for i in drawn), 'of 2026;', len(y2026), 'of 2026 in all')

if __name__ == '__main__': main(*sys.argv[1:4])
