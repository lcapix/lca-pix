'use client'

// Every column of a spreadsheet and how it was read (V2 pilot step 2d): by
// its header's name, by the organisation's saved map, by the roles given
// here, or not at all. A person can give any column another role and read
// the file again (an explicit button: changing a role reads nothing). The
// roles are saved for the next file with these columns when Apply is pressed
// with Remember ticked.

import { Button } from '@/components/lcapix/ds'
import { rolesOf, type ColumnRead, type ColumnRoles, type StructuredConnector } from '@/lib/ingest/column-roles'
import type { ColumnMapUsed } from '@/lib/import/use-import'

const HOW: Record<ColumnRead['how'], string> = {
  name: 'read by its name',
  saved: 'saved map',
  review: 'your role',
  none: 'not read',
}

export function ColumnsCard({
  columns,
  connector,
  roles,
  onRole,
  changed,
  reading,
  onReadAgain,
  columnMap,
  remember,
  onRemember,
  onForget,
}: {
  columns: ColumnRead[]
  connector: StructuredConnector
  roles: ColumnRoles
  onRole: (header: string, role: string) => void
  changed: boolean
  reading: boolean
  onReadAgain: () => void
  columnMap: ColumnMapUsed | null
  remember: boolean
  onRemember: (v: boolean) => void
  onForget: () => void
}) {
  const options = rolesOf(connector)
  const unread = columns.filter((c) => !roles[c.header] && !c.role).length
  const savedOn = columnMap?.saved_at ? new Date(columnMap.saved_at).toLocaleDateString() : null
  return (
    <section className="card" style={{ padding: 20 }} aria-labelledby="columns-h">
      <div id="columns-h" className="eyebrow" style={{ fontSize: 10, marginBottom: 10 }}>
        COLUMNS · {columns.length} IN THE FILE{unread ? ` · ${unread} NOT READ` : ''}
      </div>
      {columnMap?.source === 'saved' && (
        <p style={{ margin: '0 0 10px', fontSize: 12.5 }}>
          Read with the column map saved{columnMap.saved_from ? ` from ${columnMap.saved_from}` : ''}
          {savedOn ? ` on ${savedOn}` : ''}
          {columnMap.saved_by ? ` by ${columnMap.saved_by}` : ''}.{' '}
          <Button variant="secondary" size="small" onClick={onForget} disabled={reading}>
            Forget this map
          </Button>
        </p>
      )}
      {columns.map((c) => {
        const value = roles[c.header] ?? c.role
        return (
          <div
            key={c.header}
            style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', padding: '6px 0', borderTop: '1px solid var(--border-subtle)' }}
          >
            <span style={{ fontSize: 12.5, fontWeight: 600, minWidth: 120 }}>{c.header}</span>
            {c.sample && (
              <span className="mono" style={{ fontSize: 10.5, color: 'var(--text-tertiary)' }}>
                e.g. &quot;{c.sample}&quot;
              </span>
            )}
            <select
              className="input"
              style={{ fontSize: 11, padding: '3px 6px', height: 26, marginLeft: 'auto' }}
              value={value}
              onChange={(ev) => onRole(c.header, ev.target.value)}
              aria-label={`Role for column ${c.header}`}
            >
              {!c.role && <option value="">Not read</option>}
              {options.map(([v, label]) => (
                <option key={v} value={v}>
                  {label}
                </option>
              ))}
            </select>
            <span style={{ fontSize: 10.5, color: 'var(--text-tertiary)', minWidth: 90 }}>
              {roles[c.header] !== undefined && roles[c.header] !== c.role ? 'changed' : HOW[c.how]}
            </span>
          </div>
        )
      })}
      <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', marginTop: 12 }}>
        <Button variant="secondary" size="small" onClick={onReadAgain} busy={reading} disabled={!changed}>
          Read again with these roles
        </Button>
        {columnMap?.source === 'review' && !changed && (
          <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 12 }}>
            <input type="checkbox" checked={remember} onChange={(ev) => onRemember(ev.target.checked)} />
            Remember these roles for the next file with these columns
            {unread ? ' (columns still not read are saved as Ignore)' : ''}, when you save
          </label>
        )}
      </div>
    </section>
  )
}
