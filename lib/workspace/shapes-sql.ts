/**
 * V2 sprint, T8: what an item weighs, from a 3D file of it. The file was read when it was dropped (lib/intake/part-3d.ts); here
 * a person says which item it is and what each body is made of, and the sum (lib/shapes/weigh.ts) becomes the item's weight by
 * the same path as a weight typed on the Library (setWeight), so every product that uses the item takes it in a new version.
 *
 * What the sum was made of is kept in part_shapes (migrate-306), one row a body. Weighed again, the rows end and new ones
 * start. An item that already has a weight keeps it until the person says to replace it, having seen both.
 */
import Decimal from 'decimal.js'
import type { PoolConnection } from '@/lib/db'
import { MATERIALS } from '@/lib/shapes/densities'
import { against, kilograms, picked, saidCm3, sumWords, weigh, type Pick, type Picked, type Weighed } from '@/lib/shapes/weigh'
import { fileById, WorkspaceError } from './files'
import { boughtItems, madeItems, setWeight } from './products'
import { WorkspaceConflict } from './sql'
import type { Workspace, WsFile } from './types'

type Conn = PoolConnection
const q = async (conn: Conn, sql: string, params: unknown[] = []): Promise<any[]> => { const [r] = await conn.query(sql, params); return r as any[] }

/** Where the app keeps what it needs to write a row: the item's own row, and the file's. */
export interface ShapeRows { itemRow(itemId: string): number | undefined; documentId(fileId: string): number | undefined }

function partOf(ws: Workspace, fileId: string): WsFile {
  const f = fileById(ws, fileId)
  if (String(f.result.kind.value) !== 'part_3d') throw new WorkspaceError(`${f.name} is not a 3D file (STEP)`)
  return f
}
const bodiesOf = (f: WsFile): Weighed[] => f.result.read.lines.map((l) => ({ name: l.fields.name == null ? null : String(l.fields.name), copies: Number(l.fields.copies), volumeMm3: String(l.fields.volume_mm3) }))

/** Every item a weight can go on, with the weight it has now: the Library's, the ones products buy, and the made parts. */
function weighable(ws: Workspace) {
  const label = (s: unknown): string | null => (typeof s === 'string' ? s : (s as { label?: string } | null | undefined)?.label ?? null)
  const out = new Map<string, { id: string; name: string; group: 'Library' | 'Bought items in products' | 'Products and made parts'; weightKg: string | null; weightSource: string | null }>()
  for (const i of Object.values(ws.library)) if (i.category !== 'labour' && i.category !== 'charge' && i.category !== 'energy') out.set(i.id, { id: i.id, name: i.name, group: 'Library', weightKg: i.weightKg ?? null, weightSource: label(i.weightSource) })
  for (const i of boughtItems(ws)) if (!out.has(i.id)) out.set(i.id, { id: i.id, name: i.name, group: 'Bought items in products', weightKg: i.weightKg, weightSource: label(i.weightSource) })
  for (const i of madeItems(ws)) if (!out.has(i.id)) out.set(i.id, { id: i.id, name: i.name, group: 'Products and made parts', weightKg: i.weightKg, weightSource: label(i.weightSource) })
  return [...out.values()]
}

/** What the screen shows of one 3D file: its bodies, the items it can weigh, the materials to pick from, what it weighed before. */
export async function readShapeFile(conn: Conn, orgId: number, ws: Workspace, fileId: string) {
  const f = partOf(ws, fileId), v = f.result.read.values
  const before = await q(conn, `SELECT s.item_key, s.item_name, p.added_at::date::text AS day, a.full_name AS by_name, p.ended_at IS NULL AS now,
        string_agg(DISTINCT p.material, ', ') AS materials, round(sum(p.weight_kg), 6)::text AS kg
      FROM part_shapes p JOIN stock_items s ON s.item_id = p.item_id AND s.org_id = p.org_id LEFT JOIN account a ON a.id = p.added_by
     WHERE p.org_id = ? AND p.file_sha256 = ? GROUP BY s.item_key, s.item_name, p.added_at, a.full_name, p.ended_at IS NULL ORDER BY p.added_at DESC`, [orgId, f.sha256])
  return {
    file: { id: f.id, name: f.name }, message: f.result.message, needsUnit: f.result.asked.some((x) => x.code === 'length_unit'),
    bodies: bodiesOf(f), unit: v.drawn_in ?? null, simulated: v.simulated === 'yes',
    items: weighable(ws), materials: MATERIALS,
    before: before.map((r) => ({ item: String(r.item_name), kg: new Decimal(r.kg).toFixed(), materials: String(r.materials), day: String(r.day), by: r.by_name ?? null, now: !!r.now })),
  }
}

/** The person's Save. `was` is the weight the screen showed as the item's own: if it is another by now, nothing is saved. */
export async function saveShapeWeight(conn: Conn, orgId: number, userId: number, ws: Workspace, rows: ShapeRows, body: { fileId?: unknown; itemId?: unknown; materials?: unknown; was?: unknown; replace?: unknown }) {
  const f = partOf(ws, String(body.fileId ?? ''))
  if (f.result.asked.length) throw new WorkspaceError(`Say what unit ${f.name} is drawn in first`)
  const bodies = bodiesOf(f)
  if (!bodies.length) throw new WorkspaceError(`${f.name} gave no volume, so there is nothing to weigh by`)
  const itemId = String(body.itemId ?? '')
  const item = weighable(ws).find((i) => i.id === itemId)
  if (!item) throw new WorkspaceError(itemId ? `no Library item or bought item ${itemId}` : 'Say which item this is')
  const said = Array.isArray(body.materials) ? body.materials : []
  if (said.length !== bodies.length) throw new WorkspaceError(bodies.length === 1 ? 'Say what it is made of' : 'Say what each body is made of')
  const materials = said.map((p, i): Picked => {
    const m = picked(p as Pick)
    if (typeof m === 'string') throw new WorkspaceError(bodies.length === 1 ? m : `Body ${i + 1}${bodies[i].name ? ` (${bodies[i].name})` : ''}: ${m}`)
    return m
  })
  const { grams, volumeCm3 } = weigh(bodies, materials)
  const kg = kilograms(grams)
  if (new Decimal(kg).lte(0)) throw new WorkspaceError('It comes to less than a thousandth of a gram, too light to keep')
  if ((body.was == null ? null : String(body.was)) !== item.weightKg) throw new WorkspaceConflict(`${item.name} was given another weight since you opened this: reload it and look again`)
  if (item.weightKg != null && body.replace !== true) throw new WorkspaceError(`${item.name} already weighs ${item.weightKg} kg (${item.weightSource ?? 'source not stated'}). This file makes it ${kg} kg, ${against(kg, item.weightKg)}. Say that it replaces the one there.`)
  const simulated = f.result.read.values.simulated === 'yes'
  // The whole sum when it fits the source line (255 characters), else the sum without its sources, else what it adds up. The
  // rows below keep every part.
  const how = [sumWords(bodies, materials), sumWords(bodies, materials, false)].find((s) => s.length <= 135)
    ?? `${bodies.reduce((n, b) => n + b.copies, 0)} bodies of ${new Set(materials.map((m) => m.name)).size} materials, ${saidCm3(volumeCm3)} cm³ in all`
  const file = f.name.length > 60 ? `${f.name.slice(0, 57)}...` : f.name
  const out = setWeight(ws, { itemId, value: kg, unit: 'kg', source: `${simulated ? 'Simulated. ' : ''}Weight from a 3D file, ${file}: ${how}`, sourceKind: simulated ? 'simulated' : 'record', url: `/w/records?file=${encodeURIComponent(f.name)}` })
  const row = rows.itemRow(itemId)
  if (row == null) throw new WorkspaceError(`${item.name} is not saved yet`)
  await endShapes(conn, orgId, userId, row)
  for (const [i, b] of bodies.entries()) {
    const m = materials[i]
    await conn.query(
      `INSERT INTO part_shapes (org_id, item_id, document_id, file_name, file_sha256, length_unit, unit_said_by, body_no, body_name, copies, volume_mm3, material, density_g_cm3, density_source, density_url, simulated, added_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [orgId, row, rows.documentId(f.id) ?? null, f.name.slice(0, 255), f.sha256, String(f.result.read.values.drawn_in).slice(0, 40), String(f.result.read.values.unit_said_by) === 'person' ? 'person' : 'file', i + 1, b.name?.slice(0, 120) ?? null, b.copies, b.volumeMm3, m.name, m.density, m.source, m.url, simulated, userId],
    )
  }
  return { ...out, item: item.name, said: `Saved. ${item.name} weighs ${kg} kg a piece${out.products.length ? `; new versions of ${out.products.map((id) => ws.products.find((p) => p.id === id)?.name ?? id).join(', ')}` : ''}.` }
}

/** An item given a weight another way: what its 3D file made it is no longer its weight. */
export async function endShapes(conn: Conn, orgId: number, userId: number, itemRow: number): Promise<void> {
  await conn.query(`UPDATE part_shapes SET ended_at = now(), ended_by = ? WHERE org_id = ? AND item_id = ? AND ended_at IS NULL`, [userId, orgId, itemRow])
}
