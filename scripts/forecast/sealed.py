"""The two sealed non-housing sources as one table: source, customer, year x 12 + month - 1, kWh a day, dollars a day.

  python3 -I scripts/forecast/sealed.py forecast-data > sealed-months.csv

Written before either file was opened. UCI 321: 15-minute kW, so kWh is a quarter of the sum; a reading stamped midnight
belongs to the day before; a customer's months count from the first whole month after its first reading above zero.
EIA-861M: a utility's industrial sector in one state, in the months it reports one to three customers (so a line is close
to one plant's bill, though it is a utility's report and not a bill), EIA's own adjustment lines (88888) left out; sales in MWh, revenue in thousand dollars.
"""
import calendar, csv, io, re, sys, zipfile
from pathlib import Path

root = Path(sys.argv[1]) / 'sealed'
out = csv.writer(sys.stdout)
out.writerow(['source', 'customer', 't', 'kwh_day', 'usd_day'])


def days(t):
    return calendar.monthrange(t // 12, t % 12 + 1)[1]


def uci():
    import numpy as np, pandas as pd
    with zipfile.ZipFile(root / 'uci321' / 'a.zip') as z:
        name = next(n for n in z.namelist() if n.endswith('.txt') and 'MACOSX' not in n)
        months, begun = {}, None
        with z.open(name) as f:
            for part in pd.read_csv(f, sep=';', decimal=',', chunksize=20000, low_memory=False):
                at = pd.to_datetime(part.iloc[:, 0]) - pd.Timedelta(minutes=1)
                t = (at.dt.year * 12 + at.dt.month - 1).to_numpy()
                v = part.iloc[:, 1:].to_numpy(dtype=float)
                begun = np.full(v.shape[1], -1) if begun is None else begun
                for m in np.unique(t):
                    rows = v[t == m]
                    months[m] = months.get(m, 0) + rows.sum(axis=0) / 4
                    begun[(begun < 0) & (rows > 0).any(axis=0)] = m
                names = part.columns[1:]
    for i, who in enumerate(names):
        for m in sorted(months):
            if 0 <= begun[i] < m and months[m][i] > 0:
                out.writerow(['UCI 321', who, m, repr(float(months[m][i] / days(m))), ''])


def num(x):
    try:
        return float(str(x).replace(',', ''))
    except ValueError:
        return None


def eia():
    import openpyxl
    for book in sorted((root / 'eia861m').glob('*.xlsx')):
        wb = openpyxl.load_workbook(book, read_only=True, data_only=True)
        for ws in wb.worksheets:
            rows, cols, sector, measure = ws.iter_rows(values_only=True), None, {}, []
            for row in rows:
                cells = [re.sub(r'\s+', ' ', str(c)).strip().lower() if c is not None else '' for c in row]
                if cols is None:
                    if 'industrial' in ' '.join(cells) and 'residential' in ' '.join(cells):
                        now = ''
                        for i, c in enumerate(cells):
                            now = c or now
                            sector[i] = now
                    if 'revenue' in cells:
                        measure = cells
                    if any(c.startswith('utility number') for c in cells) and sector:
                        def at(w, inside=None):
                            return next(i for i, c in enumerate(cells if inside is None else measure) if c.startswith(w) and (inside is None or sector.get(i, '').startswith(inside)))
                        cols = dict(y=at('year'), m=at('month'), n=at('utility number'), s=at('state'), usd=at('revenue', 'industrial'), mwh=at('sales', 'industrial'), c=at('customers', 'industrial'))
                    continue
                y, m, n = num(row[cols['y']]), num(row[cols['m']]), num(row[cols['n']])
                usd, mwh, c = (num(row[cols[k]]) for k in ('usd', 'mwh', 'c'))
                if not (y and m and n) or n == 88888 or c is None or not 1 <= c <= 3:
                    continue
                t = int(y) * 12 + int(m) - 1
                out.writerow(['EIA-861M', f"{int(n)} {row[cols['s']]}", t, '' if mwh is None else repr(mwh * 1000 / days(t)), '' if usd is None else repr(usd * 1000 / days(t))])


uci()
eia()
