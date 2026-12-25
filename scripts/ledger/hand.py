"""The hand answer for a ledger of signed amounts: debits, credits and what is left, whole and by column. No app code.

python3 -I scripts/ledger/hand.py LEDGER.csv AMOUNT BY [BY ...]      a CSV to standard output for each BY (the first two
columns of a BY written CODE:NAME are the code and its name), and the whole on standard error. Exact decimals throughout.
"""
import collections
import csv
import sys
from decimal import Decimal, getcontext

getcontext().prec = 80
path, amount, *bys = sys.argv[1:]
rows = list(csv.DictReader(open(path, newline="", encoding="utf-8")))
z = Decimal(0)
two = lambda x: f"{x:.2f}" if x == x.quantize(Decimal("0.01")) else str(x.normalize())
value = [Decimal(r[amount].strip() or "0") for r in rows]
print("rows", len(rows), "debits", two(sum((v for v in value if v > 0), z)), "credits", two(-sum((v for v in value if v < 0), z)), "difference", two(sum(value, z)), file=sys.stderr)
out = csv.writer(sys.stdout, lineterminator="\n")
for by in bys:
    code, _, name = by.partition(":")
    group = collections.defaultdict(lambda: [None, 0, z, z])
    for r, v in zip(rows, value):
        g = group[r[code].strip()]
        g[0] = g[0] or (r[name].strip() if name else "")
        g[1] += 1
        g[2 if v > 0 else 3] += abs(v)
    out.writerow([code, name, "rows", "debits", "credits", "difference"])
    for k in sorted(group):
        n, c, d, cr = group[k]
        out.writerow([k, n, c, two(d), two(cr), two(d - cr)])
