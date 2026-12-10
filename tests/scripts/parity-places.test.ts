/**
 * Plan 08 P4's forced red: hide one place of the new screens and the parity check fails, naming the V2 screen no
 * place carries and the routes no carried screen calls. With every place, the check passes.
 */
import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { checkPlaces } from '../../scripts/parity/places.mjs'

const ROOT = process.cwd()
const LEDGER = path.resolve(ROOT, '..', 'research', 'v2', 'redesign', '08a-parity-ledger.md')

function ledger(): Map<string, { kind: string; id: string; stage: string }> {
  const rows = new Map()
  for (const line of readFileSync(LEDGER, 'utf8').split('\n')) {
    if (!line.startsWith('| API ') && !line.startsWith('| Screen ')) continue
    const c = line.split('|').slice(1, -1).map((s) => s.trim())
    const id = c[1].replace(/^`|`$/g, '')
    rows.set(`${c[0]} ${id}`, { kind: c[0], id, stage: c[7] })
  }
  return rows
}
const places = () => JSON.parse(readFileSync(path.join(ROOT, 'lib/workspace/places.json'), 'utf8'))

describe.skipIf(!existsSync(LEDGER))('the P4 places check', () => {
  it('passes with every place', () => {
    // Parked places (doc 14, R0) are out of the screens and their ledger rows say parked, so they are not looked for.
    expect(checkPlaces(ROOT, places(), ledger())).toEqual([])
  })
  // Site: Machines was the forced red until F8 (2026-12-10) parked it on purpose (its rows say parked); Records: Bills is
  // a live place whose screen and routes nothing else carries, so hiding it must still fail the check.
  it('fails when Records: Bills is hidden, naming V2\'s payables screen and the routes only it calls', () => {
    const p = places()
    const records = p.screens.find((s: any) => s.href === '/w/records')
    records.places = records.places.filter((x: any) => x.slug !== 'bills')
    const problems: string[] = checkPlaces(ROOT, p, ledger())
    expect(problems).toContain('P4 screen no place carries: /books/payables')
    expect(problems).toContain('P4 route no carried screen calls: /api/books/payments')
  })
  it('fails when a place\'s page does not render its component', () => {
    const p = places()
    p.screens.find((s: any) => s.href === '/w/records').places.find((x: any) => x.slug === 'bills').component = 'NotTheBillsPage'
    expect(checkPlaces(ROOT, p, ledger())).toContain('place /w/records/bills does not render NotTheBillsPage')
  })
})
