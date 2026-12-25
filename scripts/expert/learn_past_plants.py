"""What past DOE plants were told to change, and how much of their own energy each change saved: the expert's reference.

    python3 -I scripts/expert/learn_past_plants.py <ITAC_Database_20260830.xlsx> <arc-words.json> <out.json>

Learned ONLY from plants whose assessment and every recommendation are of fiscal years 2010 to 2021. The exam's plants
(FY2022 on) are dropped before anything is counted, and so are two plants kept closed for other tests. The recommendation
count the assessment sheet carries is never read. Source: DOE Industrial Assessment Centers database, public.

For each change (ITAC's ARC code) at 20 or more plants: how many plants, and the share of the plant's own yearly
electricity, demand or gas it saved (lower quarter, middle, upper quarter), for all plants and for four sizes of plant.
Money is never learned: the engine prices the share at the plant's own bills.
"""
import hashlib, json, re, sys
import numpy as np
import pandas as pd

CLOSED = ('WV0699', 'CC0028')
FIRST, LAST, MIN_PLANTS, BANDS, MIN_IN_BAND = 2010, 2021, 20, 4, 10
RES = {'EC': ('EC_plant_usage', 'EC_plant_cost'), 'ED': ('ED_plant_usage', 'ED_plant_cost'), 'E2': ('E2_plant_usage', 'E2_plant_cost')}
ACRONYMS = {'hvac': 'HVAC', 'led': 'LED', 'hid': 'HID', 'hvlp': 'HVLP', 'vfd': 'VFD', 'ro': 'RO', 'voc': 'VOC', 'co2': 'CO2'}

def num(s): return pd.to_numeric(s, errors='coerce')
def sig(x): return float(f'{x:.6g}')
def quart(s): return [sig(v) for v in np.quantile(np.asarray(s, float), [.25, .5, .75])]

def sentence(words):
    t = re.sub(r'\s+', ' ', words).strip()
    if t.upper() == t: t = ' '.join(ACRONYMS.get(w.strip('(),./').lower(), None) and w.lower().replace(w.strip('(),./').lower(), ACRONYMS[w.strip('(),./').lower()]) or w.lower() for w in t.split(' '))
    return t[:1].upper() + t[1:]

def main(book, words_file, out):
    words = json.load(open(words_file))
    x = pd.ExcelFile(book)
    names = {s.upper()[:4]: s for s in x.sheet_names}
    a, r = x.parse(names['ASSE'], dtype=object), x.parse(names['RECC'], dtype=object)
    a, r = a[~a.ID.isin(CLOSED)], r[~r.ID.isin(CLOSED)]
    a = a[[c for c in a.columns if not str(c).upper().startswith('RECC')]].drop_duplicates('ID').copy()
    a['FY'], r['FY'] = num(a.FY), num(r.FY)
    years = r.groupby('ID').FY.agg(['min', 'max'])
    a = a.join(years, on='ID')
    a = a[(a[['FY', 'min']].min(axis=1) >= FIRST) & (a[['FY', 'max']].max(axis=1) <= LAST) & a['min'].notna()].set_index('ID')
    r = r[r.ID.isin(a.index)].copy()
    assert a.FY.between(FIRST, LAST).all() and r.FY.between(FIRST, LAST).all()
    r['arc'] = num(r.ARC2).map(lambda v: f'{v:.4f}')
    ind = a.NAICS.astype(str).str[:3]
    for u, c in RES.values(): a[u], a[c] = num(a[u]), num(a[c])
    # The size cuts are kept whole: cut to six digits they put 2 plants in the wrong size (found 2026-12-25 on a real site's year).
    cuts = {R: [float(v) for v in np.quantile(a[u][a[u] > 0], np.arange(1, BANDS) / BANDS)] for R, (u, _) in RES.items()}
    # Each recommendation's saving of each resource, over the plant's own use of it.
    for R, (u, _) in RES.items():
        q, d = pd.Series(0.0, index=r.index), pd.Series(0.0, index=r.index)
        for p in 'PSTQ':
            k = r[p + 'SOURCCODE'].astype(str) == R
            q[k] += num(r.loc[k, p + 'CONSERVED']).fillna(0); d[k] += num(r.loc[k, p + 'SAVED']).fillna(0)
        r[R + 'q'], r[R + 'd'], r[R + 'u'] = q, d, r.ID.map(a[u])
    r['saved'] = sum(num(r[p + 'SAVED']).fillna(0) for p in 'PSTQ')
    r['cost'] = num(r.IMPCOST)
    changes = []
    for code, g in r.groupby('arc'):
        plants = int(g.ID.nunique())
        if plants < MIN_PLANTS or not re.fullmatch(r'[234]\.\d{4}', code): continue
        shares, has = {}, {}
        for R in RES:
            v = g[(g[R + 'u'] > 0) & (g[R + 'q'] > 0) & (g[R + 'd'] > 0)]
            has[R] = len(v) / len(g)
            if len(v) < MIN_PLANTS: continue
            s = v[R + 'q'] / v[R + 'u']; b = np.searchsorted(cuts[R], v[R + 'u'])
            shares[R] = {'n': len(v), 'all': quart(s), 'bands': [quart(s[b == k]) if (b == k).sum() >= MIN_IN_BAND else None for k in range(BANDS)]}
        main_ = max(has, key=has.get)
        main_ = main_ if has[main_] >= 0.5 and main_ in shares else None
        w = words.get(code) or words.get(code.rstrip('0'))
        pay = g[(g.cost > 0) & (g.saved > 0)]; pay = pay.cost / pay.saved
        changes.append({'code': code, 'words': sentence(w) if w else None, 'plants': plants, 'main': main_,
                        'demandToo': main_ == 'EC' and 'ED' in shares and has['ED'] / has['EC'] >= 0.5, 'needsGas': bool((g.PSOURCCODE.astype(str) == 'E2').mean() >= 0.5),
                        'shares': shares, 'payback': {'n': len(pay), 'years': quart(pay)} if len(pay) >= MIN_PLANTS else None})
    changes.sort(key=lambda c: (-c['plants'], c['code']))
    industries = {}
    for i, ids in ind.groupby(ind).groups.items():
        if not re.fullmatch(r'3[123]\d', i): continue
        n = r[r.ID.isin(ids)].groupby('arc').ID.nunique()
        industries[i] = {'plants': len(ids), 'told': {c['code']: int(n.get(c['code'], 0)) for c in changes if n.get(c['code'], 0)}}
    json.dump({
        'source': 'DOE Industrial Assessment Centers database (ITAC), assessments and recommendations of fiscal years 2010 to 2021',
        'url': 'https://itac.university/download', 'sha256': hashlib.sha256(open(book, 'rb').read()).hexdigest(),
        'wordsFrom': 'https://itac.university/index/arc', 'years': [FIRST, LAST], 'plants': len(a), 'recommendations': len(r),
        'sizeCuts': cuts, 'industries': industries, 'changes': changes}, open(out, 'w'), separators=(',', ':'))
    print(len(a), 'plants,', len(r), 'recommendations,', len(changes), 'changes;', sum(c['main'] is not None for c in changes), 'with a share of the energy; no words for', [c['code'] for c in changes if not c['words']])

if __name__ == '__main__': main(*sys.argv[1:4])
