'use client'

// The rows of a parts list that do not look like its others (lib/intake/odd.ts): each with what it says and how the reader
// takes it. The person says which are parts, and saves them all at once.

import { useState } from 'react'
import { Button, Segmented } from '@/components/lcapix/ds'
import { A_PART, NOT_A_PART, oddAnswer } from '@/lib/intake/odd'

export interface OddQuestion { code: string; text: string; reason: string; covers: string[]; proposals?: Record<string, { value: string; reason: string }> }

export function OddRows({ q, busy, onSave }: { q: OddQuestion; busy: boolean; onSave: (answer: string) => void }) {
  const [said, setSaid] = useState<Record<string, string>>(() => Object.fromEntries(q.covers.map((c) => [c, q.proposals?.[c]?.value ?? A_PART])))
  const rowOf = (ref: string) => Number(/row (\d+)$/.exec(ref)?.[1])
  return (
    <div style={{ borderTop: '1px solid var(--ds-border-subtle)', padding: '12px 0' }} data-testid="odd-rows">
      <p style={{ margin: '0 0 6px', fontWeight: 600 }}>{q.text}</p>
      <p style={{ margin: '0 0 8px', fontSize: 12, color: 'var(--ds-text-2)' }}>{q.reason}</p>
      <ul style={{ listStyle: 'none', margin: '0 0 12px', padding: 0 }}>
        {q.covers.map((ref) => {
          const why = q.proposals?.[ref]?.reason ?? '', cut = why.lastIndexOf(': ')
          return (
            <li key={ref} style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', justifyContent: 'space-between', borderTop: '1px solid var(--ds-border-subtle)', padding: '8px 0' }}>
              <span style={{ fontSize: 13, overflowWrap: 'anywhere', flex: '1 1 200px' }}>Row {rowOf(ref)}: {cut > 0 ? why.slice(0, cut) : why}
                {cut > 0 && <span style={{ display: 'block', fontSize: 12, color: 'var(--ds-text-2)' }}>{why.charAt(cut + 2).toUpperCase() + why.slice(cut + 3)}.</span>}
              </span>
              <Segmented label={`Row ${rowOf(ref)} is`} value={said[ref]} onChange={(v) => setSaid({ ...said, [ref]: v })} options={[{ value: A_PART, label: 'A part' }, { value: NOT_A_PART, label: 'Not a part' }]} />
            </li>
          )
        })}
      </ul>
      <Button variant="primary" busy={busy} onClick={() => onSave(oddAnswer(q.covers.map((ref) => ({ row: rowOf(ref), part: said[ref] === A_PART }))))}>Save these choices</Button>
    </div>
  )
}
