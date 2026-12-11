// The plant map: GET the map (the drawing, the latest proposals, the site's figures from the engine); POST /propose to
// ask the agent (names only go to the API: lib/agent/payload.ts); POST /save to keep a person's decisions and the
// places they make. A person's mistake answers 400 with a sentence and keeps nothing.
import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { booksCaller, booksError, bad, BOOKS_NOT_OPEN, ONLY_OWNER_OR_ADMIN } from '@/lib/ledger/http'
import { companyReady } from '@/lib/workspace/sql'
import { withBooks } from '@/lib/ledger/books'
import { enforceRateLimit } from '@/lib/rate-limit'
import { afterPlantEdit, libraryOf, mapState, propose, save } from '@/lib/agent/plant-map'
import { MapError } from '@/lib/agent/store'
import { addPlace, endDriver, placeHistory, PlaceError, restorePlace, retirePlace, setDriver, updatePlace } from '@/lib/plant/edit'
import { TIERS } from '@/lib/agent/payload'
import { confirmProposals, placeSpendLine, poolsState, setPlaceCapacity, setPlaceRestKey } from '@/lib/plant/pools-state'
import { setMachinePower } from '@/lib/plant/machines'
import { loadWorkspace } from '@/lib/workspace/sql'
import { placeWaste, unplaceWaste, wasteState } from '@/lib/plant/waste'

export const runtime = 'nodejs'
export const maxDuration = 300

/** Each run spends API credit: a few an hour is a person's pace. */
const AGENT_RUNS = { id: 'agent-plant-map', limit: 6, windowMs: 60 * 60 * 1000 }

const SaveBody = z.object({
  run: z.number().int().positive(),
  decisions: z.array(z.object({
    proposal: z.number().int().positive(),
    accept: z.boolean(),
    reason: z.string().max(500).optional(),
    tier: z.enum(TIERS).optional(),
    parent: z.number().int().positive().nullable().optional(),
  }).strict()).min(1).max(2000),
}).strict()

type Ctx = { params: Promise<{ path?: string[] }> }

/**
 * The plant's structure is its setup, for the owner or an admin (doc 15 gap 11, R6.8): asking the agent, saving its
 * proposals, adding, renaming, retiring and restoring places, and their drivers. The accountant keeps the cost
 * accounting on it: where spend lines go (pools), the places' capacities and the rest's keys.
 */
const OWNER_OR_ADMIN = ['owner', 'admin']
const SETUP_EDITS = new Set(['add', 'update', 'retire', 'restore', 'driver', 'end', 'machine-power'])
const mayShape = (role: string) => OWNER_OR_ADMIN.includes(role)
/** The map loads the company's view, whose first load sets the books up: the accountant waits for them (R6.8). */
const waits = async (caller: { userId: number; org: { org_id: number; org_role: string } }) =>
  !mayShape(caller.org.org_role) && !(await withBooks(caller.userId, caller.org.org_id, (c) => companyReady(c, caller.org.org_id)))

export async function GET(request: NextRequest, c: Ctx) {
  try {
    const caller = await booksCaller(request)
    if ('response' in caller) return caller.response
    if (await waits(caller)) return bad(BOOKS_NOT_OPEN, 403)
    const { path = [] } = await c.params
    const orgId = caller.org.org_id
    // R2: a place's history (its events and every driver it carried).
    if (path.length === 3 && path[0] === 'places' && path[2] === 'history' && /^\d+$/.test(path[1])) {
      return NextResponse.json(await withBooks(caller.userId, orgId, (conn) => placeHistory(conn, orgId, Number(path[1]))))
    }
    // R5a: the spend files' lines, where each is placed or proposed, the places' capacities and the rest's keys.
    if (path.length === 1 && path[0] === 'pools') return NextResponse.json(await withBooks(caller.userId, orgId, (conn) => poolsState(conn, orgId)))
    // R6.14 item 3: the year's waste streams, where each is placed or proposed, and the check against the manifests.
    if (path.length === 1 && path[0] === 'waste') {
      return NextResponse.json(await withBooks(caller.userId, orgId, async (conn) => {
        const { ws, meta } = await loadWorkspace(conn, orgId)
        const year = ws.period?.year ?? null
        const state = year == null ? null : await wasteState(conn, orgId, year, ws.products, { rowOf: (p) => meta.products.get(p.id)?.itemId, partRowOf: (p, id) => meta.products.get(p.id)?.items.get(id)?.itemId })
        return { year, waste: state }
      }))
    }
    if (path.length) return bad('Not found', 404)
    const state = await withBooks(caller.userId, orgId, (conn) => mapState(conn, orgId))
    return NextResponse.json({ ...state, may_shape: mayShape(caller.org.org_role) })
  } catch (error) {
    if (error instanceof PlaceError) return bad(error.message)
    return booksError(error, 'open the plant map')
  }
}

export async function POST(request: NextRequest, c: Ctx) {
  try {
    const caller = await booksCaller(request)
    if ('response' in caller) return caller.response
    if (await waits(caller)) return bad(BOOKS_NOT_OPEN, 403)
    const { path = [] } = await c.params
    const orgId = caller.org.org_id
    const waste = path.length === 3 && path[0] === 'waste' && (path[2] === 'place' || path[2] === 'end') ? { key: decodeURIComponent(path[1]), action: path[2] } : null
    const shaping = (path.length === 1 && (path[0] === 'propose' || path[0] === 'save')) || SETUP_EDITS.has((await plantEdit(path))?.kind ?? '') || !!waste
    if (shaping && !mayShape(caller.org.org_role)) return bad(ONLY_OWNER_OR_ADMIN, 403)
    // R6.14 item 3: a person confirms where a waste is made (waste/:key/place {placeId, basis}), or ends it (waste/:key/end).
    if (waste) {
      let body: any
      try { body = JSON.parse((await request.text()) || '{}') } catch { return bad('Invalid JSON body') }
      if (!body || typeof body !== 'object' || Array.isArray(body)) return bad('Invalid JSON body')
      const note = typeof body.note === 'string' ? body.note : undefined
      const done = await withBooks(caller.userId, orgId, async (conn) => {
        const out = waste.action === 'place'
          ? await placeWaste(conn, orgId, caller.userId, waste.key, { placeId: body.placeId, basis: body.basis, note })
          : { ended: await unplaceWaste(conn, orgId, caller.userId, waste.key, note) }
        await afterPlantEdit(conn, orgId, caller.userId)
        return { out, state: await mapState(conn, orgId) }
      })
      return NextResponse.json({ ...done.state, waste: done.out })
    }
    if (path.length === 1 && path[0] === 'propose') {
      const limited = await enforceRateLimit(AGENT_RUNS, [caller.userId])
      if (limited) return limited
      const out = await propose(caller.userId, orgId)
      const state = await withBooks(caller.userId, orgId, (conn) => mapState(conn, orgId))
      return NextResponse.json({ ...state, dropped: out.dropped, asked: { again: out.resent, stillLeftOut: out.stillLeftOut, retryFailed: out.retryFailed } })
    }
    if (path.length === 1 && path[0] === 'save') {
      let body: unknown
      try { body = JSON.parse((await request.text()) || '{}') } catch { return bad('Invalid JSON body') }
      const parsed = SaveBody.safeParse(body)
      if (!parsed.success) return bad('Say accept or reject for each proposal, and where a question goes')
      const out = await save(caller.userId, orgId, parsed.data.run, parsed.data.decisions)
      const state = await withBooks(caller.userId, orgId, (conn) => mapState(conn, orgId))
      return NextResponse.json({ ...state, saved: out })
    }
    // R2: the map edited by a person. Each edit and the shares run after it are one transaction: a refusal keeps nothing.
    const edit = await plantEdit(path)
    if (edit) {
      let body: any
      try { body = JSON.parse((await request.text()) || '{}') } catch { return bad('Invalid JSON body') }
      if (!body || typeof body !== 'object' || Array.isArray(body)) return bad('Invalid JSON body')
      const note = typeof body.note === 'string' ? body.note : undefined
      const done = await withBooks(caller.userId, orgId, async (conn) => {
        let made: number | null = null
        if (edit.kind === 'add') made = await addPlace(conn, orgId, caller.userId, { name: body.name, kind: body.kind, parentId: body.parentId == null ? null : Number(body.parentId), note })
        else if (edit.kind === 'update') await updatePlace(conn, orgId, caller.userId, edit.id, { ...('name' in body ? { name: body.name } : {}), ...('kind' in body ? { kind: body.kind } : {}), ...('parentId' in body ? { parentId: body.parentId == null ? null : Number(body.parentId) } : {}), note })
        else if (edit.kind === 'retire') await retirePlace(conn, orgId, caller.userId, edit.id, note)
        else if (edit.kind === 'restore') await restorePlace(conn, orgId, caller.userId, edit.id, note)
        else if (edit.kind === 'driver') made = await setDriver(conn, orgId, caller.userId, edit.id, { basis: body.basis, label: body.label, itemId: body.itemId ? String(body.itemId) : null, quantity: body.quantity, unit: body.unit, amount: body.amount, currency: body.currency, minutes: body.minutes, source: body.source, sourceKind: body.sourceKind, sourceUrl: body.sourceUrl, sourceYear: body.sourceYear, note }, await libraryOf(conn, orgId))
        else if (edit.kind === 'end') await endDriver(conn, orgId, caller.userId, edit.id, note)
        // R5a: pools, capacity and the rest's key.
        else if (edit.kind === 'line') await placeSpendLine(conn, orgId, caller.userId, edit.id, body.ref, body.parts)
        else if (edit.kind === 'confirm') made = await confirmProposals(conn, orgId, caller.userId, edit.id)
        else if (edit.kind === 'capacity') await setPlaceCapacity(conn, orgId, caller.userId, edit.id, body.hours, body.source)
        else if (edit.kind === 'rest-key') await setPlaceRestKey(conn, orgId, edit.id, body.basis, body.key)
        // Plan item 2: a place's machine power from its machines on the asset list.
        else if (edit.kind === 'machine-power') { const { ws } = await loadWorkspace(conn, orgId); await setMachinePower(conn, orgId, caller.userId, edit.id, ws, ws.library) }
        await afterPlantEdit(conn, orgId, caller.userId)
        return { made, state: await mapState(conn, orgId) }
      })
      return NextResponse.json({ ...done.state, made: done.made })
    }
    return bad('Not found', 404)
  } catch (error) {
    if (error instanceof MapError || error instanceof PlaceError) return bad(error.message)
    return booksError(error, 'use the plant map')
  }
}

type Edit = { kind: 'add' } | { kind: 'update' | 'retire' | 'restore' | 'driver' | 'end' | 'line' | 'confirm' | 'capacity' | 'rest-key' | 'machine-power'; id: number }
/** The map's edit paths: places, places/:id, places/:id/retire|restore|drivers, drivers/:id/end. */
async function plantEdit(path: string[]): Promise<Edit | null> {
  const id = /^\d+$/.test(path[1] ?? '') ? Number(path[1]) : null
  if (path[0] === 'places' && path.length === 1) return { kind: 'add' }
  if (path[0] === 'places' && id != null && path.length === 2) return { kind: 'update', id }
  if (path[0] === 'places' && id != null && path.length === 3 && (path[2] === 'retire' || path[2] === 'restore')) return { kind: path[2], id }
  if (path[0] === 'places' && id != null && path.length === 3 && path[2] === 'drivers') return { kind: 'driver', id }
  if (path[0] === 'drivers' && id != null && path.length === 3 && path[2] === 'end') return { kind: 'end', id }
  // R5a: pools/:document/lines (place a line), pools/:document/confirm (its proposals), places/:id/capacity|rest-key.
  if (path[0] === 'pools' && id != null && path.length === 3 && (path[2] === 'lines' || path[2] === 'confirm')) return { kind: path[2] === 'lines' ? 'line' : 'confirm', id }
  if (path[0] === 'places' && id != null && path.length === 3 && (path[2] === 'capacity' || path[2] === 'rest-key' || path[2] === 'machine-power')) return { kind: path[2], id }
  return null
}
