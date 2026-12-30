/**
 * A 3D file read in the browser, away from the page, so the page stays alive and the file is never sent: only its bodies'
 * names and volumes come back (lib/shapes). An assembly of 200 MB fits, where the upload stops at 40 MB.
 */
import { readShapeText, type SaidUnit } from './index'

export interface ReadAsk { id: number; file: File; unit?: SaidUnit }
export type ReadSaid =
  | { id: number; ok: true; sha256: string; unit: string; unitSaidBy: 'file' | 'person'; simulated: boolean; bodies: Array<{ name: string | null; copies: number; volumeMm3: string }>; unread: Array<{ name: string | null; copies: number; why: string }> }
  | { id: number; ok: false; needsUnit: boolean; why: string }

/** The largest file a browser holds as one text with room to spare. */
export const MOST_HERE = 400 * 1024 * 1024
const BUDGET = 60_000

const self_ = self as unknown as { onmessage: ((e: MessageEvent<ReadAsk>) => void) | null; postMessage(m: ReadSaid): void }
self_.onmessage = async ({ data: { id, file, unit } }) => {
  try {
    if (file.size > MOST_HERE) return self_.postMessage({ id, ok: false, needsUnit: false, why: `It is larger than ${MOST_HERE / 1024 / 1024} MB, more than is read here. Export the parts that weigh most, each on its own.` })
    const bytes = await file.arrayBuffer()
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
    const r = readShapeText(new TextDecoder('latin1').decode(bytes), { unit, each: true, budgetMs: BUDGET })
    if (!r.ok) return self_.postMessage({ id, ok: false, needsUnit: !!r.needsUnit, why: r.needsUnit ? 'It does not say what unit it is drawn in.' : r.why })
    self_.postMessage({
      id, ok: true, sha256: [...digest].map((x) => x.toString(16).padStart(2, '0')).join(''), unit: r.shape.unit, unitSaidBy: r.shape.unitSaidBy, simulated: /^SIMULATED\b/.test(r.shape.description),
      bodies: r.shape.bodies.map((b) => ({ name: b.name, copies: b.copies, volumeMm3: b.volumeMm3.toFixed(b.volumeMm3 >= 1 ? 3 : 9) })), unread: r.shape.unread ?? [],
    })
  } catch (e) { self_.postMessage({ id, ok: false, needsUnit: false, why: e instanceof Error ? e.message : 'It could not be read.' }) }
}
