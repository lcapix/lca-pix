/**
 * A confirmed refrigerant, freight or travel log becomes rows of the inventory (sprint V2, T4, C1). What the file does
 * not say (a unit, how it moved, which way, whether trips are travel or commuting, which site) the person says once for
 * the file; a row still lacking something is named and left out, the others count.
 */
import type { PoolConnection } from '@/lib/db'
import { addActivity, addRefrigerant } from '@/lib/carbon/activity'
import { gasNamed, KG_PER } from '@/lib/carbon/refrigerants'
import { FREIGHT_MODES, TRIP_MODES } from '@/lib/carbon/transport'
import { WorkspaceError } from '@/lib/workspace/files'
import type { WsFile } from '@/lib/workspace/types'

const one = <T extends string>(v: unknown, of: readonly T[]): T | null => (of.includes(v as T) ? (v as T) : null)

export async function postActivityLog(conn: PoolConnection, orgId: number, userId: number, p: { file: WsFile; documentId: number; body: any; sites: Array<{ id: number }> }): Promise<{ postedId: number; becomes: string; posted: number; refused: string[]; effect: { said: string } }> {
  const { file, body } = p, log = String(file.result.read.values.activity_log ?? '')
  const site = body?.facilityId != null ? p.sites.find((s) => s.id === Number(body.facilityId)) : p.sites.length === 1 ? p.sites[0] : undefined
  if (!site) throw new WorkspaceError('say which site the rows are for')
  const lines = file.result.read.lines.map((l) => ({ ref: l.ref, x: l.fields as Record<string, any> }))
  const refused: string[] = [], ids: number[] = []
  const kinds = log === 'freight' ? (['freight_in', 'freight_out'] as const) : (['travel', 'commuting'] as const)
  for (const { ref, x } of lines) {
    const no = (why: string) => { refused.push(`${ref}: ${why}`) }
    if (x.lacks) { no(String(x.lacks)); continue }
    const common = { facilityId: site.id, day: String(x.day), documentId: p.documentId, source: ref.slice(0, 255), sourceKind: 'record' }
    if (log === 'refrigerant') {
      const unit = one(x.unit ?? body?.unit, Object.keys(KG_PER) as Array<keyof typeof KG_PER>)
      if (!unit) throw new WorkspaceError('the file does not say the unit: is the refrigerant in lb, kg or oz?')
      if (!gasNamed(String(x.gas))) { no(`"${x.gas}" is not a refrigerant with a published value`); continue }
      ids.push(await addRefrigerant(conn, orgId, userId, { ...common, equipment: String(x.equipment).slice(0, 200), gas: String(x.gas).slice(0, 60), added: String(x.quantity), recovered: x.recovered != null ? String(x.recovered) : null, unit, invoice: x.invoice ? String(x.invoice).slice(0, 60) : null }))
      continue
    }
    const kind = one(x.direction ?? body?.kind, kinds)
    if (!kind) throw new WorkspaceError(log === 'freight' ? 'the file does not say which way the freight went: in or out?' : 'say whether the trips are business travel or commuting')
    const mode = one(x.mode ?? body?.mode, log === 'freight' ? FREIGHT_MODES : (TRIP_MODES as readonly string[]))
    if (!mode) throw new WorkspaceError(log === 'freight' ? 'the file does not say how the freight moved: by truck, rail, water or air?' : 'the file does not say how people travelled')
    const distanceUnit = one(x.distanceUnit ?? body?.distanceUnit, ['mile', 'km'] as const)
    if (!distanceUnit) throw new WorkspaceError('the file does not say the distance unit: miles or km?')
    const weightUnit = log === 'freight' ? one(x.unit ?? body?.unit, ['lb', 'kg', 'short ton', 'tonne'] as const) : null
    if (log === 'freight' && !weightUnit) throw new WorkspaceError('the file does not say the weight unit: lb, kg, short tons or tonnes?')
    ids.push(await addActivity(conn, orgId, userId, { ...common, kind, mode, distance: String(x.distance), distanceUnit, what: x.what ? String(x.what).slice(0, 300) : null, row: ref.slice(0, 120),
      ...(log === 'freight' ? { quantity: String(x.quantity), quantityUnit: weightUnit } : { times: Number(x.times) }) }))
  }
  if (!ids.length) throw new WorkspaceError(`no row of ${file.name} can be counted: ${refused.slice(0, 3).join('; ')}`)
  return { postedId: ids[0], becomes: 'activity', posted: ids.length, refused, effect: { said: `${ids.length} row${ids.length === 1 ? '' : 's'} counted on Site, Carbon${refused.length ? `; ${refused.length} left out` : ''}.` } }
}
