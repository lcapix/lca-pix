#!/usr/bin/env bash
# The public files the forecast is scored on, into the folder given (default ./forecast-data), and their sha256.
# None is kept in this repository: they are large, and NYC Open Data states no licence field for its two.
#   NYCHA electricity and heating gas bills  NYC Open Data jr24-e7cr, it56-eyq4 (NYC Open Data terms; no licence stated)
#   Austin Water plants                      data.austintexas.gov sbi4-ahzs, xtim-9ehs, vuwy-s6qv (public domain)
#   Utility sales by month, EIA-861M         www.eia.gov (US government work, public domain)
#   Electricity load, 370 clients            UCI 321 (CC BY 4.0)
# The NYC and Austin files are live: a later download can differ. docs/testing/v2-sprint/T1.md has the sha256 of the
# files that were scored.
set -euo pipefail
D="${1:-forecast-data}"; mkdir -p "$D"/{open/nycha,open/nycgas,open/austin,sealed/eia861m,sealed/uci321}
nyc=https://data.cityofnewyork.us/resource; aus=https://data.austintexas.gov/resource; eia=https://www.eia.gov/electricity/data/eia861m
cols=location,development_name,vendor_name,umis_bill_id,revenue_month,service_start_date,service_end_date,days,meter_number,estimated,current_charges,rate_class,bill_analyzed,consumption_kwh,meter_scope,tds,edp
curl -fsS "$nyc/jr24-e7cr.csv?\$select=$cols&\$order=umis_bill_id,:id&\$limit=900000" -o "$D/open/nycha/bills.csv"
curl -fsS "$nyc/it56-eyq4.csv?\$limit=900000" -o "$D/open/nycgas/gas.csv"
curl -fsS "$aus/sbi4-ahzs.csv?\$limit=5000" -o "$D/open/austin/kwh_per_mg.csv"
curl -fsS "$aus/xtim-9ehs.csv?\$limit=5000" -o "$D/open/austin/water_mg.csv"
curl -fsS "$aus/vuwy-s6qv.csv?\$limit=5000" -o "$D/open/austin/wastewater_mg.csv"
for y in 2017 2018 2019 2020; do curl -fsS "$eia/archive/xls/retail_sales_$y.xlsx" -o "$D/sealed/eia861m/$y.xlsx"; done
for y in 2021 2022 2023 2024 2025; do curl -fsS "$eia/archive/xls/sales_ult_cust_$y.xlsx" -o "$D/sealed/eia861m/$y.xlsx"; done
curl -fsS https://archive.ics.uci.edu/static/public/321/electricityloaddiagrams20112014.zip -o "$D/sealed/uci321/a.zip"
find "$D" -type f ! -name sha256.txt -exec sha256sum {} + | tee "$D/sha256.txt"
