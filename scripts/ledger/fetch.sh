#!/usr/bin/env bash
# The real ledgers T9 is measured on, into the folder given (default ./ledger-data). None is kept in this repository.
#   open    State of Oklahoma, General Ledger, FY2022 quarter 4 as first published (8 April 2022)  data.ok.gov, CC BY
#   beside  State of Oklahoma, Expenditure Summary FY2022 (the state's own totals)                  data.ok.gov, no licence stated
#   sealed  Connecticut Office of Policy and Management, municipal trial balances                    data.ct.gov, public domain
# The sealed file is never printed here: only its sha256. docs/testing/v2-sprint/T9.md says how it was picked and when it was run.
set -euo pipefail
D="${1:-ledger-data}"; mkdir -p "$D"/{open,beside,sealed}
ok=https://data.ok.gov/dataset
curl -fsSL "$ok/dd1ecf41-4abc-4886-ab0f-b84d7662d8d4/resource/9bbced1c-285b-4060-baa6-93d77159d03e/download/ledger_fy22_qtr4.csv" -o "$D/open/ledger_fy22_qtr4.csv"
curl -fsSL "$ok/3a481186-0cb2-4651-85af-34b4afb3712b/resource/166b1f84-0ade-45ad-abd4-ecd74087f2e7/download/expenditure-summary-2022.csv" -o "$D/beside/expenditure-summary-2022.csv"
curl -fsS -G https://data.ct.gov/resource/fdjf-7z7f.csv --data-urlencode fiscalyear=2019 --data-urlencode municipality=Andover \
  --data-urlencode '$order=:id' --data-urlencode '$limit=500000' -o "$D/sealed/ct-town-trial-balance.csv"
cd "$D" && sha256sum -c <<'S'
519518ddb1e21e51ba31181bc5009cc8313ef47b83b450f1b2a6450fd449c1b8  open/ledger_fy22_qtr4.csv
5e6278ae9336883e8f2d776d911f48bab65ce4fe167007500e7e6149b73a13c7  beside/expenditure-summary-2022.csv
06ebd572add5e31e1395b4988128fc4faff3ba8d19af57f7d5c9824f3d5f8ef6  sealed/ct-town-trial-balance.csv
S
