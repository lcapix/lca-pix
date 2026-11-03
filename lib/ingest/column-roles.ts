// Column roles for the structured study readers (bom, routing, equipment):
// what a person can say a spreadsheet column holds when the reader did not
// recognise its header (V2 pilot step 2d). A role is one of the reader's own
// fields, 'keep' (kept as data on each line, read by nothing) or 'ignore'.
// Pure and client-safe: the review screen lists the same roles the readers
// accept. The saved maps (lib/ingest/column-maps.ts) store these.

export type StructuredConnector = 'bom' | 'routing' | 'equipment'

/** Header → role. A header with no entry is left to the reader's own detection. */
export type ColumnRoles = Record<string, string>

export const KEEP = 'keep'
export const IGNORE = 'ignore'

/** How a column came to its role, as the review screen says it. */
export type ColumnHow = 'name' | 'saved' | 'review' | 'none'

/** One column of the file, as read. */
export interface ColumnRead {
  header: string
  /** The first non-empty value, cut to 40 characters. */
  sample: string
  /** A reader field, 'keep', 'ignore', or '' when nothing reads it. */
  role: string
  how: ColumnHow
}

/** [field, label] for each reader, in the order the screen lists them. */
export const READER_FIELDS: Record<StructuredConnector, Array<[string, string]>> = {
  bom: [
    ['part', 'Part number'],
    ['description', 'Name or description'],
    ['material', 'Material'],
    ['quantity', 'Quantity'],
    ['multiplier', 'Assemblies needed (multiplies the quantity)'],
    ['unit', 'Unit of the quantity'],
    ['weight', 'Weight per part'],
    ['weightUnit', 'Unit of the weight'],
    ['unitCost', 'Price per part'],
    ['extCost', 'Line cost'],
    ['level', 'BOM level (indent)'],
    ['opHint', 'Step that uses it'],
  ],
  routing: [
    ['seq', 'Step number'],
    ['description', 'Step name'],
    ['line', 'Line or department'],
    ['workCenter', 'Work center'],
    ['setupHrs', 'Setup time'],
    ['laborHrs', 'Labor time'],
    ['machineHrs', 'Machine time'],
    ['runHrs', 'Run time'],
    ['baseQty', 'Base quantity'],
    ['lotSize', 'Lot size'],
    ['stdFormat', 'Time format (SAP Std Format)'],
    ['rowType', 'Row type'],
    ['timeUnit', 'Time unit'],
  ],
  equipment: [
    ['asset', 'Asset tag'],
    ['workCenter', 'Work center'],
    ['power', 'Rated power'],
    ['load', 'Load factor'],
    ['count', 'How many'],
    ['description', 'Name'],
  ],
}

export const isStructuredConnector = (c: string): c is StructuredConnector => c in READER_FIELDS

/** Every role a connector accepts, with its label: its fields, then keep and ignore. */
export function rolesOf(connector: StructuredConnector): Array<[string, string]> {
  return [...READER_FIELDS[connector], [KEEP, 'Keep as data'], [IGNORE, 'Ignore']]
}

/** The reader fields a person named, field → header. */
export function namedFields(roles: ColumnRoles): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [header, role] of Object.entries(roles)) if (role !== KEEP && role !== IGNORE) out[role] = header
  return out
}

/**
 * Check roles sent by a person (or read from a saved map) against the file's
 * header row: every header must be in the file, every role one the connector
 * accepts, and a field given to one column only.
 */
export function checkColumnRoles(
  connector: StructuredConnector,
  raw: unknown,
  headers: string[],
): { ok: true; roles: ColumnRoles } | { ok: false; error: string } {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, error: 'column_roles: an object of header to role' }
  const allowed = new Set(rolesOf(connector).map(([v]) => v))
  const inFile = new Set(headers)
  const used = new Map<string, string>()
  const roles: ColumnRoles = {}
  for (const [header, role] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof role !== 'string' || !allowed.has(role)) return { ok: false, error: `column_roles: "${header}" has a role this reader does not have` }
    if (!inFile.has(header)) return { ok: false, error: `column_roles: "${header}" is not a column of this file` }
    if (role !== KEEP && role !== IGNORE) {
      const other = used.get(role)
      if (other) return { ok: false, error: `column_roles: "${header}" and "${other}" are both given the same role` }
      used.set(role, header)
    }
    roles[header] = role
  }
  return { ok: true, roles }
}

/** The columns a person kept as data. */
export const keptHeaders = (roles: ColumnRoles): string[] =>
  Object.entries(roles).filter(([, r]) => r === KEEP).map(([h]) => h)

/** One row's kept values, header → value as written (non-empty only, each cut to 500 characters). */
export function keptValues(row: Record<string, unknown>, kept: string[]): Record<string, string> | undefined {
  const out: Record<string, string> = {}
  for (const h of kept) {
    const v = String(row[h] ?? '').trim()
    if (v) out[h] = v.slice(0, 500)
  }
  return Object.keys(out).length ? out : undefined
}

/**
 * Every column of the file and how it was read: the person's role first
 * (from a saved map or at review), else the field the reader found by the
 * header's name, else nothing.
 */
export function describeColumns(
  rows: Array<Record<string, unknown>>,
  headers: string[],
  map: Record<string, string | undefined>,
  roles: ColumnRoles,
  rolesFrom: 'saved' | 'review',
): ColumnRead[] {
  const fieldOf = new Map<string, string>()
  for (const [field, header] of Object.entries(map)) if (header) fieldOf.set(header, field)
  return headers.map((header) => {
    let sample = ''
    for (const r of rows) {
      const v = String(r[header] ?? '').trim()
      if (v) {
        sample = v.slice(0, 40)
        break
      }
    }
    const given = roles[header]
    if (given) return { header, sample, role: given, how: rolesFrom }
    const field = fieldOf.get(header)
    return field ? { header, sample, role: field, how: 'name' } : { header, sample, role: '', how: 'none' }
  })
}
