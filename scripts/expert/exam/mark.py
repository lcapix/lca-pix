"""Marks the lists against what the assessors recommended. Reads the answers only when the lists' sha256 is the one given.

    <python with numpy> -I scripts/expert/exam/mark.py <lists.json> <sha256 of lists.json> <answers.json> <past-plants.json>

lists.json: {"by": who made them, "drawn": [...], "fy2026": [...]}, each {id, top: [codes], figures: {code: $ a year}}.
"""
import hashlib, json, sys
import numpy as np

SEED, DRAWS = 20261225, 10_000

def share(told, top): return len(told & set(top)) / len(told)
def marks(rows, answers, generic, name):
    codes = [{t['code'] for t in answers[p['id']]['told']} for p in rows]
    ours, base = np.array([share(c, p['top'][:10]) for c, p in zip(codes, rows)]), np.array([share(c, generic) for c in codes])
    gain, rng = ours - base, np.random.default_rng(SEED)
    boot = np.array([gain[rng.integers(0, len(gain), len(gain))].mean() for _ in range(DRAWS)])
    lo, hi = np.percentile(boot, [2.5, 97.5])
    print(f"{name}: {len(rows)} plants. Top ten covers {ours.mean():.1%} of the assessors' recommendations; generic top ten {base.mean():.1%}; gain {gain.mean()*100:+.1f} points, 95% interval {lo*100:+.1f} to {hi*100:+.1f}")
    told = [(t['saved'], p['figures'].get(t['code'])) for p in rows for t in answers[p['id']]['told'] if t['saved'] > 0]
    known = [(s, float(f)) for s, f in told if f is not None and float(f) > 0]
    within = sum(0.5 <= f / s <= 2 for s, f in known)
    print(f"   savings: {within} of {len(known)} within a factor of two = {within/len(known):.1%}; {len(told)-len(known)} of {len(told)} recommendations with a saving have no engine figure ({within/len(told):.1%} of them all)")

def main(lists_file, sha, answers_file, past_file):
    raw = open(lists_file, 'rb').read()
    if hashlib.sha256(raw).hexdigest() != sha: raise SystemExit('these are not the lists that were noted: nothing is marked')
    lists, answers = json.loads(raw), json.load(open(answers_file))
    generic = [c['code'] for c in json.load(open(past_file))['changes'][:10]]
    print('lists by:', lists['by'])
    fy = lambda p: answers[p['id']]['fy']
    marks(lists['drawn'], answers, generic, 'The 200')
    marks([p for p in lists['drawn'] if fy(p) < 2026], answers, generic, 'The 200, fiscal years 2022 to 2025')
    marks([p for p in lists['drawn'] if fy(p) == 2026], answers, generic, 'The 200, fiscal year 2026')
    if lists.get('fy2026'): marks(lists['fy2026'], answers, generic, 'Every plant of fiscal year 2026')

if __name__ == '__main__': main(*sys.argv[1:5])
