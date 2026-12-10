"""
The hand work for P3 (doc 17): R5a's hand script (r5a-hand.py, which runs R2's r2-hand.py as it stands) rerun with one
input changed, the way a person changes it on a screen. It shares no code with the app: it swaps one literal in the
hand scripts' own text and runs them, and refuses unless each swap matched exactly once.

  python -I edit-hand.py ~/lca                        the base plant as it stands (the same output as r5a-hand.py)
  python -I edit-hand.py ~/lca power=50               Machining's machine power, kWh per machining hour (was 43.4)
  python -I edit-hand.py ~/lca al=0.35                product 1's aluminium, kg a piece (was 0.30)
  python -I edit-hand.py ~/lca mach_cap=40000         Machining's practical capacity typed on the map, hours (was 45,697)

Machine power is kept as a swap because it shows something true of the base plant: at CC0015 it moves no product's
figure (the site's rest shrinks by what the steps now carry, and the rest is shared by the same machine hours), so it
cannot catch a stale screen. P3 uses edits that move the figures.

Run with the ingest venv (openpyxl), as r5a-hand.py is.
"""
import sys

ROOT = sys.argv[1] if len(sys.argv) > 1 else '.'
EDITS = dict(a.split('=', 1) for a in sys.argv[2:])
HERE = ROOT.rstrip('/') + '/research/v2/redesign/answer-sets/'
R2 = open(HERE + 'r2-plant/r2-hand.py').read()
R5A = open(HERE + 'r5a-abc/r5a-hand.py').read()

SWAPS = {
    'power': ("power = D('43.4')", "power = D('{}')"),
    'al': ("('aluminium', D('0.30'), al)", "('aluminium', D('{}'), al)"),
}


def swap(text, was, now):
    n = text.count(was)
    if n != 1:
        raise SystemExit(f'edit-hand: "{was}" is in r2-hand.py {n} times, not once: the hand script changed; fix this swap')
    return text.replace(was, now)


CAP_LINE = "cap = {p: q(hours_paid[p] * D('0.8'), 0) for p in (MACH, ASM)}  # proposed to the whole hour; the person confirms that figure"

for key, value in EDITS.items():
    if key == 'mach_cap':
        R5A = swap(R5A, CAP_LINE, CAP_LINE + f"\ncap[MACH] = D('{value}')  # edit-hand: typed on the map")
        continue
    if key not in SWAPS:
        raise SystemExit(f'edit-hand: no swap named {key} (known: {", ".join(SWAPS)}, mach_cap)')
    was, now = SWAPS[key]
    R2 = swap(R2, was, now.format(value))

READ_R2 = "open(P('research', 'v2', 'redesign', 'answer-sets', 'r2-plant', 'r2-hand.py')).read()"
if R5A.count(READ_R2) != 1:
    raise SystemExit('edit-hand: r5a-hand.py no longer reads r2-hand.py the way this expects; fix this wrapper')
R5A = R5A.replace(READ_R2, '__R2_SOURCE__')

sys.argv = ['r5a-hand.py', ROOT]
exec(compile(R5A, 'r5a-hand.py (edited)', 'exec'), {'__name__': '__main__', '__R2_SOURCE__': R2})
if EDITS:
    print('edited: ' + ', '.join(f'{k}={v}' for k, v in EDITS.items()))
