'use client'

// The table every Books page shows its records in (V2 Phase 2h, shared from
// Phase 8): a header row, numeric columns right-aligned in tabular figures,
// and one line saying what is missing when there are no rows.

import type { ReactNode } from 'react'

export function BooksTable({
  head,
  rows,
  numeric = [],
  empty,
  label,
  foot,
}: {
  head: string[]
  rows: ReactNode[][]
  /** Column indexes holding numbers. */
  numeric?: number[]
  empty: ReactNode
  /** The table's accessible name, when the section above it does not give one. */
  label?: string
  /** A totals row. */
  foot?: ReactNode[]
}) {
  if (!rows.length) return <div className="ds-card ds-card-pad ds-empty-note" style={{ marginTop: 8 }}>{empty}</div>
  const num = (i: number) => numeric.includes(i)
  return (
    <div className="ds-table-wrap" style={{ marginTop: 8, overflowX: 'auto', position: 'relative' }}>
      <table className="ds-table" aria-label={label} style={{ minWidth: head.length * 110 }}>
        <thead>
          <tr>
            {head.map((h, i) => (
              <th key={`${h}-${i}`} scope="col" className={num(i) ? 'ds-num' : undefined} style={num(i) ? { textAlign: 'right', whiteSpace: 'nowrap' } : undefined}>
                {h || <span className="ds-sr-only">Actions</span>}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              {r.map((c, j) => (
                <td key={j} className={num(j) ? 'ds-num' : undefined} style={num(j) ? { whiteSpace: 'nowrap' } : undefined}>
                  {c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
        {foot && (
          <tfoot>
            <tr>
              {foot.map((c, j) => (
                <td key={j} className={num(j) ? 'ds-num' : undefined} style={{ fontWeight: 600 }}>
                  {c}
                </td>
              ))}
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  )
}
