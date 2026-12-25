"""T8, the hand answers for the 30 real parts: volume by Open CASCADE (occ-volume.py) x the density decided for the material
word the maker publishes, beside the maker's own weight. No code of the app is used.

    <ocp-venv>/bin/python -I scripts/shapes/hand-weights.py <folder of step/<part>/ folders> > docs/testing/v2-sprint/T8-hand.tsv
    ... <folder of the second issuer's parts> <out.tsv> scripts/shapes/second-parts.tsv
"""
import importlib.util
import sys
from decimal import Decimal
from pathlib import Path

here = Path(__file__).parent
spec = importlib.util.spec_from_file_location('occ_volume', here / 'occ-volume.py')
occ = importlib.util.module_from_spec(spec)
spec.loader.exec_module(occ)

# Decided before any volume was worked out (docs/testing/v2-sprint/T8-choice.md), g/cm3.
DENSITY = {'Aluminum': '2.70', 'Steel': '7.872', 'Stainless Steel': '8.03', 'ABS Plastic': '1.06',
           # The second issuer's (docs/testing/v2-sprint/T8-second-choice.md), decided the same way.
           'aluminum 7075': '2.81', 'Accura Extreme Gray': '1.19', 'PC-ABS': '1.10'}
# The order of T8-choice.md: part, the maker's weight for one in grams, the maker's word for the material.
PARTS = [l.split('\t') for l in (Path(sys.argv[3]) if len(sys.argv) > 3 else here / 'parts.tsv').read_text().strip().split('\n')[1:]]

out = open(sys.argv[2], 'w') if len(sys.argv) > 2 else sys.stderr
print('place\tpart\tmaterial published\tg/cm3\tbodies\tmm3 by Open CASCADE\tg worked out\tg published\tdifference %', file=out, flush=True)
for n, (part, grams, word) in enumerate(PARTS, 1):
    f = next(p for p in sorted((Path(sys.argv[1]) / part).iterdir()) if p.suffix.lower() in ('.step', '.stp'))
    v = occ.volumes(str(f))
    mm3 = Decimal(f'{sum(v):.3f}')
    g = mm3 / 1000 * Decimal(DENSITY[word])
    off = (g / Decimal(grams) - 1) * 100
    print(f'{n}\t{part}\t{word}\t{DENSITY[word]}\t{len(v)}\t{mm3}\t{g:.2f}\t{grams}\t{off:+.1f}', file=out, flush=True)
