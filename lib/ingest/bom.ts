// Bill-of-materials connector — TS, deterministic. A BOM is how a plant already
// records what a product is MADE OF; this turns an ERP/CAD BOM export
// (CSV/XLSX) into an LCAPIX process model: each line item becomes a material
// INPUT flow (mapped to a material substance) with its purchased-part cost.
//
// Real BOM exports vary wildly, so columns are detected by header keyword and
// values are read the way they are written:
//   - a count ("Qty 8 ea") with a per-part weight column → mass = qty × weight;
//   - a quantity already in a mass unit (2.5 kg, 500 g) → that mass;
//   - a mass written in the cell ("4861.20 g", SolidWorks) → that unit;
//   - "Unit Cost" is multiplied by the quantity; "Extended/Total Cost" is used
//     as the line total — never the other way round;
//   - in an indented (multi-level) BOM an assembly row is not counted again:
//     its parts, listed under it, are.
// A line with no way to a mass ("8 bolts" and no weight) is surfaced for
// review, never silently turned into zero. The BOM does not say which process
// step uses each part: an operation column is kept as a placement hint, and
// the review screen asks for the step.
//
// Headers the reader does not know ("# req in assy", "cost pp") are given a
// role by a person at review, or by the organisation's saved map for that
// header row (lib/ingest/column-roles.ts): their roles come before the
// reader's own guesses.

import type { IngestCost, IngestFlow, IngestHeld, IngestNode, ProcessModel, Provenance } from './schema';
import { convertQuantity } from '@/lib/units';
import { ignoredColumnsNote, unmappedColumnNotes } from './columns';
import { parseQuantity } from './parse-values';
import { describeColumns, keptHeaders, keptValues, namedFields, type ColumnRoles } from './column-roles';

export interface BomColumnMap {
  level?: string;
  part?: string;
  description?: string;
  material?: string;
  quantity?: string;
  /** How many of the assembly the line belongs to are needed (a wheel's parts, times six wheels). */
  multiplier?: string;
  weight?: string;
  unit?: string;
  weightUnit?: string;
  unitCost?: string;
  extCost?: string;
  opHint?: string;
}
type Field = keyof BomColumnMap;

const HEADER_PATTERNS: Record<Field, RegExp> = {
  level: /^(level|lvl|bom\s*level|indent(ed)?\s*level|indent)$/i,
  part: /^(part|part\s*(no|nbr|number|#|id|code)|component|component\s*(no|number|id|code)|item|item\s*(no|nbr|number|code|#|id)|sku|article)$/i,
  description: /^(description|name|part\s*name|item\s*name|component\s*name|part\s*description|item\s*description|title)$/i,
  material: /^(material|matl|material\s*(type|grade|spec|name)|substance|composition|raw\s*material)$/i,
  quantity: /^(qty|quantity|qty\s*per|quantity\s*per|count|pcs|qty\s*req(uired)?|required\s*qty|qnty|no\s*req)$/i,
  // Read from a person's role only: one published file naming it is not enough to guess it by name.
  multiplier: /(?!)/,
  weightUnit: /^(weight\s*unit|mass\s*unit|wt\s*unit|weight\s*uom|mass\s*uom)$/i,
  weight: /^(mass|weight|net\s*weight|net\s*wt|gross\s*weight|unit\s*weight|unit\s*mass|weight\s*(each|per\s*unit|per\s*part)|mass\s*(each|per\s*unit)|wt)$/i,
  unit: /^(unit|uom|u\/?m|units|unit\s*of\s*measure|qty\s*unit|quantity\s*unit)$/i,
  extCost: /^(extended\s*cost|ext\s*cost|extended\s*price|total\s*cost|line\s*cost|line\s*total|amount|total|total\s*price)$/i,
  unitCost: /^(unit\s*cost|unit\s*price|price|rate|cost\s*each|price\s*each|cost\s*per\s*unit|std\s*cost|standard\s*cost|valuation\s*rate|cost)$/i,
  opHint: /^(operation|op|op\s*(no|seq)|operation\s*(no|seq)|routing\s*op(eration)?|used\s*(at|in)|where\s*used|work\s*cent(er|re)|consumed\s*at|station)$/i,
};
const ORDER: Field[] = [
  'level', 'part', 'description', 'material', 'quantity', 'weightUnit', 'weight', 'unit', 'extCost', 'unitCost', 'opHint',
];

/** Whether a cleaned header is one this connector understands (for table location). */
export function isBomHeader(h: string): boolean {
  const s = String(h ?? '').trim();
  return ORDER.some((f) => HEADER_PATTERNS[f].test(s));
}

/**
 * Detect which spreadsheet columns hold which BOM field: a person's roles
 * first (a column they named or set aside is never guessed at), then by
 * header text for the rest.
 */
export function detectBomColumns(headers: string[], roles: ColumnRoles = {}): BomColumnMap {
  const map: BomColumnMap = namedFields(roles) as BomColumnMap;
  for (const h of headers) {
    const key = String(h ?? '').trim();
    if (!key || key.startsWith('__') || roles[h]) continue;
    const field = ORDER.find((f) => !map[f] && HEADER_PATTERNS[f].test(key));
    if (field) map[field] = h;
  }
  return map;
}

const isMassUnit = (u: string) => !!u && convertQuantity(1, u, 'kg') !== null;
const round = (x: number, dp: number) => Math.round(x * 10 ** dp) / 10 ** dp;

export interface BomOptions {
  /** Mass units named in headers ("Weight (kg)"), from the sheet reader. */
  massHints?: Record<string, string>;
  decimalComma?: boolean;
  /** Roles a person gave the columns, at review or in a saved map. */
  roles?: ColumnRoles;
  rolesFrom?: 'saved' | 'review';
}

/**
 * Build a ProcessModel from BOM rows (array of {header: value} objects).
 * `productName` names the assembly (falls back to the file name).
 */
export function structureBom(
  rows: Array<Record<string, unknown>>,
  docName: string,
  productName?: string,
  opts: BomOptions = {},
): ProcessModel {
  const headers = rows.length ? Object.keys(rows[0]).filter((h) => !h.startsWith('__')) : [];
  const roles = opts.roles ?? {};
  const cols = detectBomColumns(headers, roles);
  const kept = keptHeaders(roles);
  const dc = !!opts.decimalComma;
  const loc = `BOM ${docName}`;
  const product = (productName || docName.replace(/\.(csv|xlsx?|tsv)$/i, '')).trim() || 'Assembled product';

  const nodes: IngestNode[] = [];
  const flows: IngestFlow[] = [];
  const costs: IngestCost[] = [];
  const held: IngestHeld[] = [];
  const notes: string[] = [];

  nodes.push({
    name: product,
    tier: 'product',
    parent: null,
    description: `The product, as the bill of materials ${docName} gives it.`,
    quantity: 1,
    unit: 'unit',
    provenance: { doc: docName, locator: loc, snippet: `product=${product}` },
  });
  // Lines land on one "Purchased materials" operation in a new case; appended
  // to a routing case, each line is placed on its own step at review.
  const leaf = product.toLowerCase() === 'purchased materials' ? 'Purchased materials (BOM)' : 'Purchased materials';
  nodes.push({ name: leaf, tier: 'operation', parent: product, quantity: 1, unit: 'unit', provenance: { doc: docName, locator: loc } });

  // Indented BOM: an assembly row is followed by deeper rows (its parts).
  const levelOf = (r: Record<string, unknown>): number | null => {
    if (!cols.level) return null;
    const v = String(r[cols.level] ?? '').trim();
    if (!v) return null;
    if (/^\d+(\.\d+)+$/.test(v)) return v.split('.').length;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  };
  const levels = rows.map(levelOf);
  const isAssembly = (i: number): boolean => {
    const l = levels[i];
    if (l === null) return false;
    for (let j = i + 1; j < rows.length; j++) {
      const lj = levels[j];
      if (lj !== null) return lj > l;
    }
    return false;
  };

  let assemblies = 0;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const rowNo = Number(r.__row) || i + 2;
    if (isAssembly(i)) {
      assemblies++;
      continue;
    }
    const cell = (c?: string) => (c ? String(r[c] ?? '').trim() : '');
    const label = cell(cols.description) || cell(cols.part);
    const material = cell(cols.material);
    const substanceText = material || label;
    if (!substanceText) continue;
    const opHint = cell(cols.opHint);

    const q = cols.quantity ? parseQuantity(r[cols.quantity], { decimalComma: dc }) : null;
    // "# req in assy" x "assembly multiplier": a blank or unreadable multiplier is one.
    const multRead = cols.multiplier ? parseQuantity(r[cols.multiplier], { decimalComma: dc }) : null;
    const mult = multRead && multRead.value > 0 ? multRead.value : 1;
    const count = q ? q.value * mult : null;
    const values = keptValues(r, kept);
    const unit = cell(cols.unit) || q?.unit || '';
    const w = cols.weight ? parseQuantity(r[cols.weight], { decimalComma: dc }) : null;
    const wUnit =
      cell(cols.weightUnit) ||
      w?.unit ||
      (cols.weight ? opts.massHints?.[cols.weight] ?? '' : '') ||
      (!cols.quantity ? unit : '');

    // Mass: count × per-part weight, or a quantity already in a mass unit.
    let massQty: number | null = null;
    let massUnit = '';
    let how = '';
    if (w && w.value > 0 && isMassUnit(wUnit)) {
      massQty = (count ?? mult) * w.value;
      massUnit = wUnit;
      how = q ? ` (${q.value}${mult !== 1 ? ` × ${mult}` : ''} × ${w.value} ${wUnit})` : '';
    } else if (q && isMassUnit(unit)) {
      massQty = count;
      massUnit = unit;
      how = mult !== 1 ? ` (${q.value} × ${mult})` : '';
    }
    if (q?.estimate || w?.estimate) {
      notes.push(`Line "${label || material}": a range was given, so the midpoint was used. Check it.`);
    }

    const prov: Provenance = {
      doc: docName,
      locator: `${loc}, row ${rowNo}`,
      snippet: `${label || material}${q ? ` qty=${q.value} ${unit}` : ''}${mult !== 1 ? ` x${mult}` : ''}${how}`,
    };

    if (massQty !== null && massQty > 0) {
      flows.push({
        node: leaf,
        substance_text: substanceText,
        direction: 'input',
        quantity: round(massQty, 6),
        unit: massUnit,
        provenance: prov,
        label: label || undefined,
        op_hint: opHint || undefined,
        ...(values ? { kept: values } : {}),
      });
    } else {
      // Held, not dropped: the case keeps the line until a mass is given.
      held.push({
        node: leaf,
        substance_text: substanceText,
        reason: 'no_mass',
        quantity: count,
        unit: unit || (count !== null ? 'ea' : ''),
        provenance: prov,
        label: label || undefined,
        ...(values ? { kept: values } : {}),
      });
      notes.push(
        `Line "${label || material}" has no mass (` +
          `${count !== null ? `${count} ${unit || '?'}` : 'no quantity'}). It needs a mass per part to ` +
          `count as material, so it is not counted yet.`,
      );
    }

    // Purchased-part cost: an extended/total cost is the line total; a unit
    // cost is per unit of the quantity, so it is multiplied by it.
    const ext = cols.extCost ? parseQuantity(r[cols.extCost], { decimalComma: dc }) : null;
    const uc = cols.unitCost ? parseQuantity(r[cols.unitCost], { decimalComma: dc }) : null;
    // A line cost is for one assembly's worth: it is multiplied too.
    const qtyForCost = count ?? mult;
    const amount = ext ? ext.value * mult : uc ? uc.value * qtyForCost : null;
    if (amount !== null && amount !== 0) {
      costs.push({
        node: leaf,
        category: 'material',
        amount: round(amount, 2),
        basis: ext
          ? `line cost from BOM${mult !== 1 ? ` × ${mult} assemblies` : ''}${label ? ` (${label})` : ''}`
          : `${qtyForCost} ${unit || 'ea'} × $${uc!.value} from BOM${label ? ` (${label})` : ''}`,
        provenance: prov,
        label: label || undefined,
        op_hint: opHint || undefined,
      });
    }
  }

  if (!cols.material && !cols.part && !cols.description) {
    notes.push('No part or material column was found: check the headers of the bill of materials.');
  }
  if (held.length) {
    const n = held.length;
    notes.push(
      `${n} ${n === 1 ? 'line has' : 'lines have'} no mass, so ${n === 1 ? 'it is' : 'they are'} left out of the impact. ` +
        `Applied, ${n === 1 ? 'it waits' : 'they wait'} in Held lines on the case for a mass per part; or add a mass or weight column to count ${n === 1 ? 'it' : 'them'}.`,
    );
  }
  if (assemblies) {
    notes.push(`${assemblies} assembly row(s) were not counted again: their parts are listed under them.`);
  }
  // Nothing silently lost: report every column we did NOT map, and the ones a
  // person set aside.
  notes.push(...unmappedColumnNotes(rows, [...Object.values(cols), ...Object.keys(roles)]));
  const ignored = ignoredColumnsNote(roles);
  if (ignored) notes.push(ignored);

  return {
    product_name: product,
    case_name: product.slice(0, 100),
    nodes,
    flows,
    costs,
    source_docs: [docName],
    notes,
    held,
    columns: describeColumns(rows, headers, { ...cols }, roles, opts.rolesFrom ?? 'review'),
  };
}
