/**
 * The emissions each impact method has no factor for (R8), read from what scripts/factor-import/build_methods_297.py
 * wrote beside migrate-297: every emission and resource use anywhere in a dataset's supply chain, and per method and
 * category the ones with no factor. They count for nothing in a result, so they are counted and named here, never
 * dropped in silence. Server only (a 300 kB list).
 */
import data from './method-gaps.json'
import type { CatalogueMethod } from './impact-methods'

const D = data as unknown as {
  media: string[]; names: string[]; where: string; flows: number[]
  gaps: Record<string, Record<string, string>>; sets: string[]; datasets: Record<string, string[]>
}
const bits = (s: string) => Buffer.from(s, 'base64')
let setOf: Map<string, number> | null = null
const setsFor = (ids: string[]) => {
  setOf ??= new Map(Object.entries(D.datasets).flatMap(([k, l]) => l.map((d) => [d, Number(k)] as const)))
  return [...new Set(ids.map((d) => setOf!.get(d)).filter((x): x is number => x != null))].map((k) => bits(D.sets[k]))
}

/** The emissions of these datasets with no factor, each once per where it goes: per category, and in no category at all. */
export function noFactor(method: CatalogueMethod, datasets: string[]): { of: number; byCategory: Record<string, string[]>; inNone: string[] } {
  const held = setsFor(datasets)
  const named = (test: (byte: number) => number) => {
    const out = new Set<number>()
    for (let i = 0; i < D.flows.length; i++) {
      const bit = 128 >> (i & 7), k = i >> 3
      if (test(k) & bit && held.some((h) => h[k] & bit)) out.add(D.flows[i])
    }
    return [...out].map((n) => `${D.names[n]} (${D.media[Number(D.where[n])]})`).sort((a, b) => a.localeCompare(b))
  }
  const cats = Object.entries(D.gaps[method]).map(([c, s]) => [c, bits(s)] as const)
  return {
    of: named(() => 255).length,
    byCategory: Object.fromEntries(cats.map(([c, g]) => [c, named((k) => g[k])])),
    inNone: named((k) => cats.reduce((a, [, g]) => a & g[k], 255)),
  }
}
