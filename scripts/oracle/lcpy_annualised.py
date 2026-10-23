"""
The lcpy oracle for annualised cost (V2 Phase 3 gate; decision D3).

Runs lcpy's own compiled functions (lcpy/cython_files/calc: cost_calculation_
time_series to discount, annualized_cost to annualise) on published inputs and
writes tests/fixtures/lcpy/annualised.json, which tests/lib/costing/annualised.
test.ts checks lib/costing/annualised.ts against (within 0.01%). The CI needs
no Python: the fixture is committed, and this script says how it was made.

Building lcpy's calc for the Python at hand (lcpy ships a CPython 3.11 build;
its generated calc.c targets numpy 1.x):
  1. copy lcpy/cython_files/calc.c to a scratch folder;
  2. replace `__pyx_v_d->subarray->shape` with
     `PyDataType_SUBARRAY(__pyx_v_d)->shape` (numpy 2's accessor);
  3. build it: python setup.py build_ext --inplace, with an Extension('calc',
     ['calc.c'], include_dirs=[numpy.get_include()]);
  4. run: python -I scripts/oracle/lcpy_annualised.py <folder with calc.so>.

Inputs (each real or published):
  - lcpy's own LCC example: capex 110 in one construction year, ten operating
    years, a 5% rate, continuous discount factors exp(-r t);
  - IRS Pub 946's office furniture, $10,000, in one construction year, with
    WV0661's energy, $101,150 a year (DOE ITAC, FY2024), for seven operating
    years (the furniture's 7-year class), at lcpy's example rate;
  - Pub 946's two bases, $5,100 and $10,000, as two construction years, to
    test the compounding of capital (a test of the arithmetic, not a project).
"""
import json
import sys

import numpy as np

sys.path.insert(0, sys.argv[1])
import calc  # noqa: E402  lcpy's compiled module

CASES = [
    {"name": "lcpy LCC example: capex 110, 10 years, 5%, continuous", "capex": ["110"], "opex": ["0"] * 10, "rate": "0.05", "discount": "continuous"},
    {"name": "Pub 946 furniture with WV0661 energy, 7 years, 5%, annual", "capex": ["10000"], "opex": ["101150"] * 7, "rate": "0.05", "discount": "annual"},
    {"name": "Pub 946 furniture with WV0661 energy, 7 years, 5%, continuous", "capex": ["10000"], "opex": ["101150"] * 7, "rate": "0.05", "discount": "continuous"},
    {"name": "Pub 946 bases as two construction years, WV0661 energy, 7 years, 5%, annual", "capex": ["5100", "10000"], "opex": ["101150"] * 7, "rate": "0.05", "discount": "annual"},
]


def run(case):
    r = float(case["rate"])
    n = len(case["opex"])
    m = len(case["capex"])
    t = np.arange(n, dtype=np.float64)
    factors = np.exp(-r * t) if case["discount"] == "continuous" else (1.0 + r) ** (-t)
    opex = np.array([[float(x) for x in case["opex"]]], dtype=np.float64)
    capex = np.array([[float(x) for x in case["capex"]]], dtype=np.float64)
    _, discounted = calc.cost_calculation_time_series([opex], factors, 1.0, False)
    _, infrastructure = calc.cost_calculation_time_series([capex], np.ones(m), 1.0, True)
    a_capex, a_opex, a_cost = calc.annualized_cost([discounted], [discounted], [infrastructure], m, r)
    return {**case, "lcpy": {"annualised_capex": float(a_capex[0, 0]), "annualised_opex": float(a_opex[0, 0]), "annualised": float(a_cost[0, 0])}}


if __name__ == "__main__":
    out = {"source": "lcpy (BSD-3) calc.pyx annualized_cost, built per scripts/oracle/lcpy_annualised.py", "numpy": np.__version__, "cases": [run(c) for c in CASES]}
    json.dump(out, sys.stdout, indent=2)
    print()
