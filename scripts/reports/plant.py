"""The plant's part of Aerospace filtration, product 1, by hand: DOE ITAC CC0015's 2023 bills (1,925,687 kWh, 8,327 MMBtu of gas) and the
simulated routing (machining: 43.4 kWh an hour, 12 minutes one, 45,600 of each of two like products a year)."""
import json
from decimal import Decimal as D, getcontext
getcontext().prec = 40
grid = D('0.267710216774') + D('0.00002041165665') * 27 + D('0.00000272155422') * 273
gas = D('53.06') + D('0.001') * 27 + D('0.0001') * 273
one = D('43.4') * 12 / 60; made = 45600
bills = 1925687 * grid + 8327 * gas; steps = 2 * made * one * grid
print(json.dumps([{'label': 'Machine power', 'item': 'electricity', 'amount': float(one), 'unit': 'kWh'}, {'label': "the share of the site's bills", 'kg': float((bills - steps) / 2 / made)}]))
