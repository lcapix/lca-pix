"""Cradle-to-gate impact results for every process in an FLCAC JSON-LD package (doc 14, R1).

The package is the Federal LCA Commons' "Commons Merged" build: USLCI, the US Electricity Baseline and Woody biomass,
linked across packages by their authors' own default providers, with the IPCC GWP and TRACI 2.2 methods (CC0 data).
This module does what openLCA does to get a product system's results, without openLCA:

  1. Units: every exchange is converted to its flow's reference unit (unit group factor over flow-property factor).
  2. Technosphere matrix A: one column per process, or per product of a multi-output process under its own default
     allocation (physical, economic or causal factors as the process states them). Outputs positive, inputs negative.
     A product input links to its default provider; with none, to the one process that makes that flow; otherwise it
     is cut off and recorded. Avoided products credit their provider; waste outputs are demand on the treatment.
  3. Intervention matrix B: elementary flows, inputs negative and outputs positive (openLCA's sign convention), and a
     characterisation matrix C whose factors for input flows are negated, so a resource use counts positive.
  4. h = C B A^-1 e for every column at once: one sparse LU of A transposed and k right-hand sides.

Nothing here edits an amount: values are the package's own, converted only by its own unit factors.
Run with python -I (the package is downloaded data, read from its zip, never unpacked).
"""
from __future__ import annotations

import json
import re
import zipfile
from collections import Counter, defaultdict
from dataclasses import dataclass, field

import numpy as np
import scipy.sparse as sp
from scipy.sparse.linalg import splu


def _read(z: zipfile.ZipFile, prefix: str) -> list[dict]:
    return [json.loads(z.read(n)) for n in z.namelist() if n.startswith(prefix + '/') and n.endswith('.json')]


@dataclass
class Column:
    process: str        # process @id
    product: str        # flow @id of the product (or treated waste) this column provides
    name: str           # the process name
    product_name: str
    location: str
    unit: str           # the product flow's reference unit: results are per 1 of it
    category: str
    ptype: str
    package: str        # the process tag naming its data package (USLCI_Database_Public, ...)
    year: int | None
    alloc: str | None   # the allocation applied, when the process has several products
    period: tuple[int | None, int | None] = (None, None)
    is_ref: bool = True  # the process's own quantitative reference (False: a co-product column under allocation)
    location_code: str = ''


@dataclass
class Package:
    columns: list[Column] = field(default_factory=list)
    A: sp.csc_matrix | None = None
    B: sp.csc_matrix | None = None
    U: sp.csc_matrix | None = None                       # cut-off product inputs: (flow) x column
    envi: list[tuple[str, bool]] = field(default_factory=list)   # B rows: (flow @id, is input)
    cutoff_flows: list[str] = field(default_factory=list)
    flow_names: dict[str, str] = field(default_factory=dict)
    flow_units: dict[str, str] = field(default_factory=dict)
    flow_cats: dict[str, str] = field(default_factory=dict)
    log: Counter = field(default_factory=Counter)
    methods: dict[str, dict] = field(default_factory=dict)  # method name -> {category name: (unit, {flow: cf per ref unit})}


RELEASE_YEAR = 2026  # the package's release (1.2026-11.0): a data period ending later is a validity horizon, not data


def period(p: dict) -> tuple[int | None, int | None]:
    """The years the process's data describe (its documentation's validFrom and validUntil), each None when absent or a
    placeholder: the package uses 1899-12-31 and 9998-12-31 for "not stated"."""
    doc = p.get('processDocumentation') or {}
    out = []
    for k in ('validFrom', 'validUntil'):
        v = doc.get(k)
        y = int(str(v)[:4]) if v and re.match(r'^\d{4}', str(v)) else None
        out.append(y if y is not None and 1950 <= y <= 2100 else None)
    return out[0], out[1]


def data_year(start: int | None, end: int | None) -> int | None:
    """The year a factor is said to describe: the end of its data period, unless that end is a validity horizon past the
    release (2099, 2033), when the start is."""
    if end is not None and end <= RELEASE_YEAR:
        return end
    return start


def _year(p: dict) -> int | None:
    return data_year(*period(p))


def load(zip_path: str, extra_methods: list[str] | None = None) -> Package:
    z = zipfile.ZipFile(zip_path)
    pk = Package()
    # Units: each unit's factor to its group's reference unit.
    unit_cf: dict[str, float] = {}
    unit_name: dict[str, str] = {}
    for g in _read(z, 'unit_groups'):
        for u in g.get('units', []):
            unit_cf[u['@id']] = float(u.get('conversionFactor', 1.0))
            unit_name[u['@id']] = u.get('name', '')
    fp_group: dict[str, str] = {}
    for fp in _read(z, 'flow_properties'):
        fp_group[fp['@id']] = (fp.get('unitGroup') or {}).get('@id', '')
    group_ref_unit: dict[str, str] = {}
    for g in _read(z, 'unit_groups'):
        ref = next((u for u in g.get('units', []) if u.get('isRefUnit') or u.get('referenceUnit')), None)
        group_ref_unit[g['@id']] = ref['name'] if ref else ''
    # Flows: the factor of each of their flow properties, and the reference one.
    flow_fp: dict[str, dict[str, float]] = {}
    flow_ref_fp: dict[str, str] = {}
    flow_type: dict[str, str] = {}
    for f in _read(z, 'flows'):
        fid = f['@id']
        flow_type[fid] = f.get('flowType', '')
        pk.flow_names[fid] = f.get('name', '')
        pk.flow_cats[fid] = f.get('category', '') or ''
        flow_fp[fid] = {}
        for x in f.get('flowProperties', []):
            fpid = (x.get('flowProperty') or {}).get('@id')
            flow_fp[fid][fpid] = float(x.get('conversionFactor', 1.0))
            if x.get('isRefFlowProperty'):
                flow_ref_fp[fid] = fpid
        pk.flow_units[fid] = group_ref_unit.get(fp_group.get(flow_ref_fp.get(fid, ''), ''), '')

    def conv(e: dict) -> float:
        """An exchange's amount in its flow's reference unit."""
        fid = e['flow']['@id']
        a = float(e.get('amount', 0.0))
        u = (e.get('unit') or {}).get('@id')
        fpid = (e.get('flowProperty') or {}).get('@id') or flow_ref_fp.get(fid)
        ucf = unit_cf.get(u, 1.0)
        fcf = flow_fp.get(fid, {}).get(fpid, 1.0)
        if u not in unit_cf:
            pk.log['unit not found (taken as the reference unit)'] += 1
        return a * ucf / fcf

    procs = {p['@id']: p for p in _read(z, 'processes')}
    locs = {l['@id']: l.get('code') or '' for l in _read(z, 'locations')}
    ftype = lambda e: e['flow'].get('flowType') or flow_type.get(e['flow']['@id'], '')
    # An avoided product (recovered electricity, displaced boiler heat): FLCAC's JSON-LD names it isAvoidedProduct and
    # files it on the input side. It is a credit: entered as an output of the process, so it lowers the demand on its
    # provider, as openLCA does. (Reading the key as "avoidedProduct" missed every one: R1 gate, 2026-12-08.)
    avoided = lambda e: bool(e.get('isAvoidedProduct') or e.get('avoidedProduct'))

    # What each process provides: its product outputs (not avoided) and the waste it treats (a waste input).
    provides: dict[str, list[str]] = {}
    providers_of: dict[str, list[str]] = defaultdict(list)
    for pid, p in procs.items():
        out = []
        for e in p.get('exchanges', []):
            t = ftype(e)
            if (t == 'PRODUCT_FLOW' and not e.get('isInput') and not avoided(e)) or (t == 'WASTE_FLOW' and e.get('isInput')):
                out.append(e['flow']['@id'])
        provides[pid] = out
        for f in set(out):
            providers_of[f].append(pid)

    # Columns: a process, or one per product under its default allocation.
    col_of: dict[tuple[str, str], int] = {}
    plan: list[tuple[str, str, str | None]] = []
    for pid, p in procs.items():
        prods = list(dict.fromkeys(provides[pid]))
        method = p.get('defaultAllocationMethod')
        qref = next((e for e in p.get('exchanges', []) if e.get('isQuantitativeReference')), None)
        if len(prods) > 1 and method in ('PHYSICAL_ALLOCATION', 'ECONOMIC_ALLOCATION', 'CAUSAL_ALLOCATION'):
            for f in prods:
                plan.append((pid, f, method))
        else:
            if len(prods) > 1:
                pk.log['multi-output with no allocation: linked by its reference only'] += 1
            f = qref['flow']['@id'] if qref else (prods[0] if prods else None)
            if f is None:
                pk.log['process with no reference product: skipped'] += 1
                continue
            plan.append((pid, f, None))
    for i, (pid, f, _m) in enumerate(plan):
        col_of[(pid, f)] = i

    def af_for(p: dict, method: str | None, product: str):
        """The allocation factor for one exchange of this column."""
        if method is None:
            return lambda e: 1.0
        facs = p.get('allocationFactors', [])
        phys = {x['product']['@id']: float(x['value']) for x in facs if x.get('allocationType') == 'PHYSICAL_ALLOCATION' and 'product' in x}
        econ = {x['product']['@id']: float(x['value']) for x in facs if x.get('allocationType') == 'ECONOMIC_ALLOCATION' and 'product' in x}
        causal: dict[int, float] = {}
        for x in facs:
            if x.get('allocationType') == 'CAUSAL_ALLOCATION' and x.get('product', {}).get('@id') == product and x.get('exchange'):
                causal[int(x['exchange'].get('internalId', -1))] = float(x['value'])
        if method == 'PHYSICAL_ALLOCATION':
            v = phys.get(product)
            if v is None:
                pk.log['physical factor missing: 1 used'] += 1
                v = 1.0
            return lambda e, v=v: v
        if method == 'ECONOMIC_ALLOCATION':
            v = econ.get(product)
            if v is None:
                pk.log['economic factor missing: 1 used'] += 1
                v = 1.0
            return lambda e, v=v: v
        fallback = phys.get(product, 1.0)

        def causal_f(e):
            k = int(e.get('internalId', -1))
            if k in causal:
                return causal[k]
            pk.log['causal factor missing: physical (or 1) used'] += 1
            return fallback
        return causal_f

    n = len(plan)
    Ai, Aj, Av = [], [], []
    Bi, Bj, Bv = [], [], []
    Ui, Uj, Uv = [], [], []
    envi_ix: dict[tuple[str, bool], int] = {}
    cut_ix: dict[str, int] = {}

    def row_for(fid: str, default: str | None) -> int | None:
        if default and (default, fid) in col_of:
            return col_of[(default, fid)]
        if default:
            pk.log['default provider does not provide the flow'] += 1
        cands = [q for q in providers_of.get(fid, []) if (q, fid) in col_of]
        if len(cands) == 1:
            pk.log['linked to the only provider'] += 1
            return col_of[(cands[0], fid)]
        pk.log['cut off: no provider' if not cands else 'cut off: several providers, none named'] += 1
        return None

    for c, (pid, f, method) in enumerate(plan):
        p = procs[pid]
        af = af_for(p, method, f)
        ref = next((e for e in p.get('exchanges', []) if e['flow']['@id'] == f and ((ftype(e) == 'PRODUCT_FLOW' and not e.get('isInput') and not avoided(e)) or (ftype(e) == 'WASTE_FLOW' and e.get('isInput')))), None)
        ref_amount = conv(ref)
        Ai.append(c); Aj.append(c); Av.append(ref_amount)
        for e in p.get('exchanges', []):
            if e is ref:
                continue
            t, fid, inp = ftype(e), e['flow']['@id'], bool(e.get('isInput'))
            a = conv(e)
            if t == 'ELEMENTARY_FLOW':
                k = envi_ix.setdefault((fid, inp), len(envi_ix))
                Bi.append(k); Bj.append(c); Bv.append((-a if inp else a) * af(e))
            elif t == 'PRODUCT_FLOW':
                if not inp and not avoided(e):
                    continue  # a co-product: allocated to its own column, or left out under no allocation
                r = row_for(fid, (e.get('defaultProvider') or {}).get('@id'))
                amt = a * af(e)
                used = inp and not avoided(e)   # bought in: a demand on its provider; avoided: a credit
                if r is None:
                    k = cut_ix.setdefault(fid, len(cut_ix))
                    Ui.append(k); Uj.append(c); Uv.append(amt if used else -amt)
                else:
                    Ai.append(r); Aj.append(c); Av.append(-amt if used else amt)
            elif t == 'WASTE_FLOW':
                if inp:
                    pk.log['waste input that is not the reference: left out'] += 1
                    continue
                r = row_for(fid, (e.get('defaultProvider') or {}).get('@id'))
                amt = a * af(e)
                if r is None:
                    k = cut_ix.setdefault(fid, len(cut_ix))
                    Ui.append(k); Uj.append(c); Uv.append(amt)
                else:
                    Ai.append(r); Aj.append(c); Av.append(-amt)
        loc = (p.get('location') or {})
        tags = p.get('tags') or []
        qref = next((e for e in p.get('exchanges', []) if e.get('isQuantitativeReference')), None)
        pk.columns.append(Column(
            process=pid, product=f, name=p.get('name', ''), product_name=pk.flow_names.get(f, ''),
            location=loc.get('name') or loc.get('code') or '', unit=pk.flow_units.get(f, ''),
            category=p.get('category', '') or '', ptype=p.get('processType', ''), package=tags[0] if tags else '',
            year=_year(p), alloc=method, period=period(p), is_ref=bool(qref) and qref['flow']['@id'] == f,
            location_code=locs.get(loc.get('@id', ''), ''),
        ))

    pk.A = sp.csc_matrix((Av, (Ai, Aj)), shape=(n, n))
    pk.envi = [None] * len(envi_ix)  # type: ignore
    for k, i in envi_ix.items():
        pk.envi[i] = k
    pk.B = sp.csc_matrix((Bv, (Bi, Bj)), shape=(len(envi_ix), n))
    pk.cutoff_flows = [None] * len(cut_ix)  # type: ignore
    for k, i in cut_ix.items():
        pk.cutoff_flows[i] = k
    pk.U = sp.csc_matrix((Uv, (Ui, Uj)), shape=(len(cut_ix), n))
    pk.methods = read_methods(z, unit_cf, flow_fp, flow_ref_fp)
    for extra in extra_methods or []:
        ez = zipfile.ZipFile(extra)
        for name, cats in read_methods(ez, unit_cf, flow_fp, flow_ref_fp).items():
            pk.methods.setdefault(name, cats)
    return pk


def read_methods(z: zipfile.ZipFile, unit_cf, flow_fp, flow_ref_fp) -> dict[str, dict]:
    """Each method's categories: {name: (unit, {flow @id: factor per 1 of the flow's reference unit})}."""
    cats = {c['@id']: c for c in _read(z, 'lcia_categories')}
    out: dict[str, dict] = {}
    for m in _read(z, 'lcia_methods'):
        mc = {}
        for ref in m.get('impactCategories', []):
            c = cats.get(ref['@id'])
            if not c:
                continue
            cf = {}
            for x in c.get('impactFactors', []):
                # A factor for one place (TRACI 2.2 eutrophication, by state and county) is not the general one: openLCA
                # leaves it out of a result that is not worked out place by place, and so does this.
                if x.get('location'):
                    continue
                fid = x['flow']['@id']
                u = (x.get('unit') or {}).get('@id')
                fpid = (x.get('flowProperty') or {}).get('@id') or flow_ref_fp.get(fid)
                # value is per 1 [u] of property fp; per 1 reference unit of the flow: value * fp factor / unit factor.
                cf[fid] = float(x['value']) * flow_fp.get(fid, {}).get(fpid, 1.0) / unit_cf.get(u, 1.0)
            mc[c['name']] = (c.get('refUnit', ''), cf)
        out[f"{m['name']}"] = mc
    return out


def characterisation(pk: Package, method: str, categories: list[str]) -> sp.csr_matrix:
    """C: categories x B rows, a factor negated for an input flow (openLCA's convention)."""
    rows, cols, vals = [], [], []
    m = pk.methods[method]
    for i, cat in enumerate(categories):
        cf = m[cat][1]
        for k, (fid, inp) in enumerate(pk.envi):
            v = cf.get(fid)
            if v:
                rows.append(i); cols.append(k); vals.append(-v if inp else v)
    return sp.csr_matrix((vals, (rows, cols)), shape=(len(categories), len(pk.envi)))


class Solver:
    def __init__(self, pk: Package):
        self.pk = pk
        self.lu = splu(pk.A.T.tocsc())
        self.lu_direct = splu(pk.A.tocsc())

    def all_columns(self, M: sp.spmatrix) -> np.ndarray:
        """(M A^-1): M's rows for every column, from one LU of A transposed."""
        rhs = np.asarray(M.T.todense()) if sp.issparse(M) else M.T
        X = self.lu.solve(rhs)
        return X.T

    def scaling(self, c: int) -> np.ndarray:
        e = np.zeros(self.pk.A.shape[0]); e[c] = 1.0
        return self.lu_direct.solve(e)
