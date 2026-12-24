/** A refrigerant, freight or travel log as Records reads it (sprint V2, T4). */
export type ActivityLogKind = 'refrigerant' | 'freight' | 'travel'
export interface ActivityLogRow {
  row: number; day: string | null
  /** What keeps the row out of the numbers, in words; empty when nothing does. */
  lacks: string[]
  gas?: string | null; equipment?: string; recovered?: string | null; invoice?: string | null
  distance?: string | null; distanceUnit?: string | null; mode?: string | null; direction?: 'freight_in' | 'freight_out' | null; times?: number | null; what?: string | null
  /** The amount put in, or the load, as written, and its unit (null: the file does not say). */
  quantity?: string | null; unit?: string | null
}
