/**
 * R5a: what the map's Pools panel reads and what its buttons do. Every change is one transaction with the shares run
 * after it (afterPlantEdit): a place's capacity rate is worked again from its pool, then the site's rest is shared again.
 */
import Decimal from 'decimal.js'
import type { PoolConnection } from '@/lib/db'
import { loadWorkspace } from '@/lib/workspace/sql'
import { serviceOfItem } from './loads'
import { placeRows } from './places'
import {
  capacities, placeLine, PRACTICAL_SHARE, PRACTICAL_SOURCE, poolRows, refreshPoolRate, setCapacity, spendFiles, SPEND_KINDS,
  type PlaceForPool, type SpendFile,
} from './pools'
import { PlaceError } from './edit'
import { addAssetColumns, machinesState } from './machines'
import { ensureListAssets, listRows, syncListAssets } from './asset-rows'
import { restKeys, setRestKey, DEFAULT_KEYS } from '@/lib/workspace/shares'

type Conn = PoolConnection
const D = (x: Decimal.Value) => new Decimal(x)

async function placesForPools(conn: Conn, orgId: number, ws: Awaited<ReturnType<typeof loadWorkspace>>['ws']): Promise<PlaceForPool[]> {
  const rows = await placeRows(conn, orgId)
  const places = ws.places ?? {}
  return rows.filter((r) => r.active).map((r) => ({
    id: String(r.id), name: r.name, kind: r.kind,
    machine: !!places[String(r.id)]?.drivers.some((d) => d.basis === 'hour' && d.item && serviceOfItem(d.item) != null),
  }))
}

/** A place's practical capacity proposed from the payroll file: its department's hours paid x 80% (Kaplan and Anderson). */
export interface CapacityProposal { placeId: string; place: string; hours: string; source: string }

export async function poolsState(conn: Conn, orgId: number) {
  const { ws } = await loadWorkspace(conn, orgId, { lines: { kinds: [...SPEND_KINDS] } })
  const places = await placesForPools(conn, orgId, ws)
  await addAssetColumns(conn, orgId, ws)
  // Plan item 2: the machines are read from their rows of `assets` (a list confirmed before rows were kept gets them now).
  await ensureListAssets(conn, orgId, ws)
  const files = spendFiles(ws, await poolRows(conn, orgId), places, await listRows(conn, orgId))
  const caps = await capacities(conn, orgId)
  const proposals: CapacityProposal[] = []
  for (const f of files.filter((x) => x.kind === 'payroll_summary')) {
    for (const l of f.lines) {
      const at = places.find((p) => p.kind !== 'site' && p.name.trim().toLowerCase() === l.name.trim().toLowerCase())
      if (!at || l.hours == null || !D(l.hours).gt(0) || caps.has(at.id)) continue
      proposals.push({
        placeId: at.id, place: at.name, hours: D(l.hours).times(PRACTICAL_SHARE).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toFixed(),
        source: `${f.name}: ${l.name} ${D(l.hours).toFixed()} h paid x 80% (${PRACTICAL_SOURCE})`,
      })
    }
  }
  const keys = await restKeys(conn, orgId)
  return {
    files, places,
    // Plan item 2: the machines on the asset lists by place, the depreciation tie and the repairs line.
    machines: await machinesState(conn, orgId, ws, places),
    capacities: [...caps.entries()].map(([placeId, c]) => ({ placeId, place: places.find((p) => p.id === placeId)?.name ?? placeId, ...c })),
    proposals,
    keys: Object.fromEntries(places.filter((p) => p.kind === 'site' || keys.has(Number(p.id))).map((p) => [p.id, keys.get(Number(p.id)) ?? DEFAULT_KEYS])),
  }
}

async function fileOf(conn: Conn, orgId: number, documentId: number): Promise<SpendFile> {
  const state = await poolsState(conn, orgId)
  const f = state.files.find((x) => x.documentId === documentId)
  if (!f) throw new PlaceError('That spend file is not read on Records yet: confirm what it is there first')
  return f
}

/** Place one line (whole, or split between places) and work the changed places' rates again. */
export async function placeSpendLine(conn: Conn, orgId: number, userId: number, documentId: number, ref: unknown, parts: unknown): Promise<void> {
  if (!Array.isArray(parts)) throw new PlaceError('Say where the line goes')
  const f = await fileOf(conn, orgId, documentId)
  const changed = await placeLine(conn, orgId, userId, f, String(ref ?? ''), parts)
  for (const id of changed) await refreshPoolRate(conn, orgId, userId, id)
  if (f.kind === 'asset_list') await followPlaces(conn, orgId, userId)
}

/** Plan item 2: a machine's row of `assets` moves with its line on Pools (the row says where it sits). */
async function followPlaces(conn: Conn, orgId: number, userId: number): Promise<void> {
  const { ws } = await loadWorkspace(conn, orgId, { lines: { kinds: ['asset_list'] } })
  await syncListAssets(conn, orgId, userId, ws)
}

/** Every line of a file not placed yet goes where its proposal says (a person's one click for the file). */
export async function confirmProposals(conn: Conn, orgId: number, userId: number, documentId: number): Promise<number> {
  const f = await fileOf(conn, orgId, documentId)
  const changed = new Set<number>()
  let n = 0
  for (const l of f.lines) {
    if (l.rows.length || D(l.amount).isZero()) continue
    const note = `as proposed: ${l.proposal.reason}`.slice(0, 500)
    const parts = l.proposal.parts?.length
      ? l.proposal.parts.map((p) => ({ amount: p.amount, placed: p.placed, placeId: p.placeId, note }))
      : [{ amount: l.amount, placed: l.proposal.placed, placeId: l.proposal.placeId, note }]
    const ids = await placeLine(conn, orgId, userId, f, l.ref, parts)
    ids.forEach((x) => changed.add(x))
    n++
  }
  for (const id of changed) await refreshPoolRate(conn, orgId, userId, id)
  if (f.kind === 'asset_list' && n) await followPlaces(conn, orgId, userId)
  return n
}

export async function setPlaceCapacity(conn: Conn, orgId: number, userId: number, placeId: number, hours: unknown, source: unknown): Promise<void> {
  await setCapacity(conn, orgId, placeId, hours, source)
  await refreshPoolRate(conn, orgId, userId, placeId)
}

export async function setPlaceRestKey(conn: Conn, orgId: number, placeId: number, basis: unknown, key: unknown): Promise<void> {
  try { await setRestKey(conn, orgId, placeId, basis, key) } catch (e) { throw new PlaceError((e as Error).message) }
}
