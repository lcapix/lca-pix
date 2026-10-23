"""
The lcpy oracle for NPV (V2 Phase 6 gate; decision D3).

Runs lcpy's compiled npv_calculation on WV0661's recommendations 1 to 5 (DOE
ITAC, FY2024: implementation cost as one construction year's capital, the
assessors' annual savings as the yearly inflow) over lcpy's LCC example's ten
operating years at its 5% rate, with annual and with continuous discount
factors; and npv_calculation_depreciation on a loan that should leave NPV
unchanged (half of $1,000 borrowed at the discount rate over five years, no
tax), to record what lcpy returns. Writes tests/fixtures/lcpy/npv.json. Build
lcpy's calc as scripts/oracle/lcpy_annualised.py says, then:

  python -I scripts/oracle/lcpy_npv.py <folder with calc.so> <path to itac.json>
"""
import json
import sys

import numpy as np

sys.path.insert(0, sys.argv[1])
import calc  # noqa: E402  lcpy's compiled module

itac = json.load(open(sys.argv[2]))
YEARS, RATE = 10, 0.05


def factors(kind, n):
    t = np.arange(n, dtype=np.float64)
    return np.exp(-RATE * t) if kind == "continuous" else (1.0 + RATE) ** (-t)


def lcpy_npv(capex, inflow, kind):
    d = factors(kind, YEARS)
    _, costs = calc.cost_calculation_time_series([np.zeros((1, YEARS))], d, -1.0, False)
    _, revenue = calc.cost_calculation_time_series([np.full((1, YEARS), inflow)], d, 1.0, False)
    _, infra = calc.cost_calculation_time_series([np.array([[capex]])], np.ones(1), -1.0, True)
    return float(calc.npv_calculation([costs], [revenue], [infra], 1, d)[0][0])


cases = []
for rec in itac["recommendations"][:5]:
    capex = rec["costCents"] / 100
    inflow = sum(r["savedCents"] or 0 for r in rec["resources"]) / 100
    for kind in ("annual", "continuous"):
        cases.append({
            "name": f"{rec['superId']}: ${capex:,.2f} once, ${inflow:,.2f} a year for {YEARS} years at {RATE:.0%}, {kind}",
            "capex": [f"{capex:.2f}"], "flows": [f"{inflow:.2f}"] * YEARS, "rate": str(RATE), "discount": kind,
            "lcpy_npv": lcpy_npv(capex, inflow, kind),
        })

# A loan at the discount rate should not change NPV; lcpy's answer is kept as it comes.
d = factors("annual", 5)
_, oc = calc.cost_calculation_time_series([np.zeros((1, 5))], d, -1.0, False)
_, rv = calc.cost_calculation_time_series([np.zeros((1, 5))], d, 1.0, False)
_, ic = calc.cost_calculation_time_series([np.array([[1000.0]])], np.ones(1), -1.0, True)
plain = float(calc.npv_calculation([oc], [rv], [ic], 1, d)[0][0])
loaned = float(calc.npv_calculation_depreciation([oc], [rv], [ic], 1, d, 0.0, 0.5, 5, 0.05, 5)[0][0])

out = {
    "source": "lcpy (BSD-3) calc.pyx npv_calculation and npv_calculation_depreciation, built per scripts/oracle/lcpy_annualised.py",
    "numpy": np.__version__,
    "cases": cases,
    "loan_probe": {"capex": "1000", "loan_share": "0.5", "loan_rate": "0.05", "loan_years": 5, "rate": "0.05", "tax_rate": "0", "lcpy_npv_without_loan": plain, "lcpy_npv_with_loan": loaned},
}
json.dump(out, sys.stdout, indent=2)
print()
