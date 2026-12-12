/**
 * What an edit on the plant moved (2026-12-11, Shreya: "if edited at one place does it tell what other things will be
 * affected by it?"). The tier map before the edit against the tier map after it, box by box: each figure that changed at
 * the precision the map prints it (a cent, a tenth of a kg), the products first, then the places, Overheads, the site,
 * what comes in and the waste. Words only, from the two maps' own figures: nothing is computed here that the map does
 * not already show.
 */
import Decimal from 'decimal.js'
import type { TierBox, TierFig, TierMap, TierMode } from './tier-map'

export interface MovedFig {
  mode: TierMode
  /** The figure as the map printed it before, or its words when it had no figure. */
  before: string
  after: string
  /** "up $13,715.39" or "down 2.3 kg", when both sides are figures. */
  by: string | null
}
export interface Moved {
  key: string
  kind: TierBox['kind']
  name: string
  /** The box's name before, when the edit renamed it. */
  was: string | null
  change: 'new' | 'gone' | 'moved'
  figs: MovedFig[]
}

const ORDER: Array<TierBox['kind']> = ['product', 'place', 'rest', 'site', 'input', 'waste']
const MODES: TierMode[] = ['cost', 'carbon']
/** Half of what the map prints: a cent for cost, a tenth of a kg for carbon. */
const STEP: Record<TierMode, Decimal> = { cost: new Decimal('0.005'), carbon: new Decimal('0.05') }

const commas = (s: string) => s.replace(/^(\d+)/, (w) => w.replace(/\B(?=(\d{3})+(?!\d))/g, ','))
/** A figure as the map prints it: dollars to the cent, kg to a tenth. */
export function printed(mode: TierMode, v: Decimal): string {
  return mode === 'cost' ? `$${commas(v.abs().toFixed(2))}` : `${commas(v.abs().toFixed(1))} kg`
}
const said = (mode: TierMode, f: TierFig | undefined): string =>
  f?.value != null ? printed(mode, new Decimal(f.value)) : f?.words ?? 'no figure'

function fig(mode: TierMode, a: TierFig, b: TierFig): MovedFig | null {
  if (a.value == null && b.value == null) return (a.words ?? '') === (b.words ?? '') ? null : { mode, before: said(mode, a), after: said(mode, b), by: null }
  if (a.value == null || b.value == null) return { mode, before: said(mode, a), after: said(mode, b), by: null }
  const d = new Decimal(b.value).minus(a.value)
  // Compared as printed, so a change smaller than what the map shows is not a change.
  if (printed(mode, new Decimal(a.value)) === printed(mode, new Decimal(b.value)) && d.abs().lt(STEP[mode])) return null
  return { mode, before: said(mode, a), after: said(mode, b), by: `${d.isNeg() ? 'down' : 'up'} ${printed(mode, d)}` }
}

/** Every box whose figures the edit changed, or that it added or took away; empty when nothing on the map moved. */
export function whatMoved(before: TierMap | null, after: TierMap | null): Moved[] {
  if (!after) return []
  const modes = MODES.filter((m) => before?.has[m] || after.has[m])
  const old = new Map((before?.boxes ?? []).map((b) => [b.key, b]))
  const out: Array<Moved & { at: number }> = []
  after.boxes.forEach((b, at) => {
    const a = old.get(b.key)
    if (!a) {
      out.push({ key: b.key, kind: b.kind, name: b.name, was: null, change: 'new', at, figs: modes.filter((m) => b[m].value != null).map((m) => ({ mode: m, before: 'not on the map', after: said(m, b[m]), by: null })) })
      return
    }
    const figs = modes.map((m) => fig(m, a[m], b[m])).filter((f): f is MovedFig => !!f)
    const was = a.name !== b.name ? a.name : null
    if (figs.length || was) out.push({ key: b.key, kind: b.kind, name: b.name, was, change: 'moved', at, figs })
  })
  const now = new Set(after.boxes.map((b) => b.key))
  ;(before?.boxes ?? []).forEach((a, i) => {
    if (now.has(a.key)) return
    out.push({ key: a.key, kind: a.kind, name: a.name, was: null, change: 'gone', at: after.boxes.length + i, figs: modes.filter((m) => a[m].value != null).map((m) => ({ mode: m, before: said(m, a[m]), after: 'not on the map', by: null })) })
  })
  out.sort((x, y) => ORDER.indexOf(x.kind) - ORDER.indexOf(y.kind) || x.at - y.at)
  return out.map(({ at: _at, ...m }) => m)
}

/** One line for a moved box: "Machining: cost $3,706,284.61 → $3,720,000.00 (up $13,715.39); carbon ...". */
export function movedLine(m: Moved): string {
  const figs = m.figs.map((f) => `${f.mode} ${f.before} → ${f.after}${f.by ? ` (${f.by})` : ''}`).join('; ')
  const name = m.was ? `${m.name} (was ${m.was})` : m.name
  if (m.change === 'new') return `${name} is new on the map${figs ? `: ${m.figs.map((f) => `${f.mode} ${f.after}`).join('; ')}` : ''}`
  if (m.change === 'gone') return `${name} is no longer on the map${figs ? `: it was ${m.figs.map((f) => `${f.mode} ${f.before}`).join('; ')}` : ''}`
  return figs ? `${name}: ${figs}` : `${name}: renamed, its figures unchanged`
}
