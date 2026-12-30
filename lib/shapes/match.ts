/**
 * Which part of a product's list a 3D file, or a body in an assembly's file, is (her yes of 2026-12-30: "one 3D file would
 * weigh the whole assembly"). A suggestion a person confirms, never a match made for them. Two ways:
 *
 *   a file of one part    its name starts with the part's own number, or is the part's name: every body in it is that part.
 *                         Refused when a body in it could not be measured, for the part would come out too light.
 *   an assembly           its bodies by name. The same name as a part's; or words in common with one part more than with any
 *                         other AND as many of them placed as the list says go in (one in both says little: then three words).
 *                         A count alone, or words alone, is no match.
 *
 * One piece weighs what all the bodies matched to it hold, over how many pieces they are. A bought assembly (a motor, a board)
 * is never matched, and "foot + nut" not by words: its body in the file is a shell or one piece of it, and no one density weighs it. Browser-safe, pure.
 */
import Decimal from 'decimal.js'
import { isAssembly } from '@/lib/factors/offers'

export interface PartIn { itemId: string; name: string; code: string | null; quantity: string | null }
export interface BodyIn { name: string | null; copies: number; volumeMm3: string }
export interface FileIn { name: string; bodies: BodyIn[]; unread: Array<{ name: string | null; copies: number }> }
export interface ShapeMatch {
  itemId: string
  file: number
  /** Which of the file's bodies. */
  bodies: number[]
  /** How many pieces those bodies are. */
  pieces: number
  /** One piece, in cubic millimetres. */
  volumeMm3: string
  why: string
  /** The number or the whole name says so; otherwise words and a count do, and the person should look. */
  sure: boolean
}
/** Bodies of one name in one file that no part was suggested for, for the person to say. */
export interface Loose {
  file: number; name: string; bodies: number[]; pieces: number; volumeMm3: string
  /** The part whose name is nearest, when one is: shown first, never ticked. */
  maybe: string | null
  /** The drawing gave it a name; "Body1" is a program's own. */
  named: boolean
}

const stemOf = (file: string) => file.replace(/\.(step|stp|p21)$/i, '').trim()
/** "1410mm 6060 profile (2)", "Gantry_V2 v25", "M6x25 v4(Mirror)": a program's own endings, not the part's name. */
export const plain = (s: string) => {
  let t = s.replace(/_/g, ' ').trim(), was = ''
  while (t !== was) { was = t; t = t.replace(/\s*\((?:\d+|mirror)\)\s*$/i, '').replace(/\s+v\d+$/i, '').trim() }
  return t
}
const key = (s: string) => plain(s.replace(/\[[^\]]*\]/g, ' ')).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
const COMMON = new Set(['the', 'and', 'for', 'with', 'of', 'x', 'on', 'one', 'both', 'side', 'sides', 'part', 'parts', 'body', 'component', 'assembly', 'set', 'type'])
/** The words of a name, a letter and its number both together and apart: "I-6060" gives i, 6060. */
const wordsOf = (s: string) => new Set(key(s.replace(/(\d)\.(?=\d)/g, '$1p')).split(' ').filter((w) => w && !COMMON.has(w)).map((w) => (/^[a-z]{4,}s$/.test(w) ? w.slice(0, -1) : w)))
/** What a word in common is worth: a size or a number says most, a long word more than a short one. */
const worth = (w: string) => (/\d/.test(w) ? (w.length >= 3 ? 3 : 1) : w.length >= 5 ? 2 : w.length >= 3 ? 1 : 0.5)

const sum = (bodies: BodyIn[], at: number[]) => at.reduce((n, i) => n.plus(new Decimal(bodies[i].volumeMm3).times(bodies[i].copies)), new Decimal(0))
const per = (v: Decimal, pieces: number) => v.div(pieces).toDecimalPlaces(3).toFixed()

const near = (a: Decimal, b: Decimal, by: string) => a.minus(b).abs().lte(Decimal.max(a, b).times(by))
interface Group { name: string; key: string; bodies: number[]; pieces: number; volume: Decimal; one: Decimal; missing: number }
/** Bodies of one name and one size together: six profiles saved as "profile", "profile (1)" ... are six of one part, and two
 *  lengths of one rail are two parts. The same size under two names that say the same ("6060 profile", "I-type profile 6060")
 *  is one part too. */
function groupsOf(f: FileIn): Group[] {
  const out: Group[] = []
  f.bodies.forEach((b, i) => {
    const name = plain(b.name ?? '') || `Body ${i + 1}`, k = b.name ? key(b.name) || name : `#${i}`, one = new Decimal(b.volumeMm3)
    if (one.lte(0)) return
    const words = wordsOf(name)
    const g = out.find((x) => (x.key === k && near(x.one, one, '0.01')) || (near(x.one, one, '0.0005') && words.size >= 2 && !NAMELESS.test(name) && within(words, wordsOf(x.name))))
    if (g) { g.bodies.push(i); g.pieces += b.copies; g.volume = g.volume.plus(one.times(b.copies)) } else out.push({ name, key: k, bodies: [i], pieces: b.copies, volume: one.times(b.copies), one, missing: 0 })
  })
  // One that could not be measured counts with the measured ones of its name, when they are all one size.
  for (const u of f.unread) { const of = u.name ? out.filter((g) => g.key === key(u.name!)) : []; if (of.length === 1) of[0].missing += u.copies }
  return out
}
const within = (a: Set<string>, b: Set<string>) => { const [s, l] = a.size <= b.size ? [a, b] : [b, a]; return s.size >= 2 && [...s].every((w) => l.has(w)) }
/** "Body1", "Component3", "Solid": a program's word for a body it was never given a name for. */
const NAMELESS = /^(?:body|component|solid|part|compound|shape|imported|extrude|boss)?\s*\d*$/i

export function matchShapes(parts: PartIn[], files: FileIn[]): { matches: ShapeMatch[]; loose: Loose[]; notes: string[] } {
  const matches: ShapeMatch[] = [], loose: Loose[] = [], notes: string[] = []
  const taken = new Map<string, string>()
  const take = (m: ShapeMatch) => {
    const was = taken.get(m.itemId)
    if (was) {
      // "Busbar pair" with a file for each bar, or a mount drawn twice: which it is only a person can say.
      const first = matches.find((x) => x.itemId === m.itemId)!
      if (first.sure) { first.sure = false; first.why = `${files[m.file].name} looks like it too, and only ${was} is weighed here` }
      notes.push(`${files[m.file].name} and ${was} both look like ${parts.find((p) => p.itemId === m.itemId)!.name}. The first is used: if it is made of both, type what they weigh together.`); return
    }
    taken.set(m.itemId, files[m.file].name); matches.push(m)
  }
  const assemblies: number[] = []
  files.forEach((f, fi) => {
    const stem = stemOf(f.name), k = key(stem)
    const numbered = parts.filter((p) => p.code && p.code.trim().length >= 3 && stem.toLowerCase().startsWith(p.code.trim().toLowerCase()) && !/[a-z0-9]/i.test(stem[p.code.trim().length] ?? ' '))
    const named = numbered.length ? numbered : parts.filter((p) => key(p.name) === k)
    if (named.length !== 1) {
      if (named.length > 1) notes.push(`${f.name} could be ${named.map((p) => p.name).join(' or ')}: say which.`)
      if (named.length > 1 || f.bodies.reduce((n, b) => n + b.copies, 0) < 2) { if (f.bodies.length) loose.push({ file: fi, name: stem, bodies: f.bodies.map((_, i) => i), pieces: 1, volumeMm3: per(sum(f.bodies, f.bodies.map((_, i) => i)), 1), maybe: null, named: true }) } else assemblies.push(fi)
      return
    }
    if (isAssembly(named[0].name)) { notes.push(`${f.name}: ${named[0].name} is made of many materials, so its volume does not say what it weighs. Type it.`); return }
    if (f.unread.length) { notes.push(`${f.name}: ${f.unread.length} of its ${f.unread.length + f.bodies.length} bodies could not be measured, so it would come out too light. Type what ${named[0].name} weighs.`); return }
    if (!f.bodies.length) return
    const all = f.bodies.map((_, i) => i)
    take({ itemId: named[0].itemId, file: fi, bodies: all, pieces: 1, volumeMm3: per(sum(f.bodies, all), 1), sure: true, why: numbered.length ? `its file name starts with ${named[0].code}` : 'its file has its name' })
  })
  for (const fi of assemblies) {
    const f = files[fi], groups = groupsOf(f).sort((a, b) => b.volume.comparedTo(a.volume))
    // Every pair's score: the words in common, less half of what the file's name says that the part's does not.
    const words = groups.map((g) => wordsOf(g.name)), partWords = parts.map((p) => wordsOf(p.name))
    const bought = parts.map((p) => /\s\+\s/.test(p.name) || isAssembly(p.name))
    const has = (p: number, w: string) => partWords[p].has(w) || (/\d/.test(w) && w.length >= 4 && [...partWords[p]].some((x) => x.length >= 4 && /\d/.test(x) && (x.startsWith(w) || w.startsWith(x)) && Math.abs(x.length - w.length) === 1 && /[a-z]$/.test(x.length > w.length ? x : w)))
    const common = (g: number, p: number) => [...words[g]].filter((w) => has(p, w))
    const worthOf = (ws: string[]) => ws.reduce((n, w) => n + worth(w), 0)
    const score = (g: number, p: number) => { const both = common(g, p); return bought[p] ? 0 : worthOf(both) - 0.5 * worthOf([...words[g]].filter((w) => !both.includes(w))) }
    const counts = (g: number, p: number) => parts[p].quantity != null && new Decimal(parts[p].quantity!).eq(groups[g].pieces + groups[g].missing)
    const free = (p: number) => !taken.has(parts[p].itemId)
    const left: number[] = []
    groups.forEach((g, gi) => {
      const put = (p: number, sure: boolean, why: string) => take({ itemId: parts[p].itemId, file: fi, bodies: g.bodies, pieces: g.pieces, volumeMm3: per(g.volume, g.pieces), sure, why })
      if (NAMELESS.test(g.name)) return void left.push(gi)
      const sizes = groups.filter((x) => x.key === g.key).length
      const same = parts.map((_, i) => i).filter((p) => free(p) && !isAssembly(parts[p].name) && (key(parts[p].name) === g.key || (!!parts[p].code && parts[p].code!.length >= 3 && g.key === key(parts[p].code!))))
      if (same.length === 1 && (sizes === 1 || counts(gi, same[0]))) return put(same[0], true, 'the same name')
      const ranked = parts.map((_, p) => ({ p, s: score(gi, p) })).filter((x) => x.s >= 2 && common(gi, x.p).length >= (g.pieces + g.missing > 1 ? 2 : 3) && counts(gi, x.p) && free(x.p)).sort((a, b) => b.s - a.s)
      const [first, second] = ranked
      // The best for this name, and this name the best for that part among the names the count also fits.
      if (!first || (second && second.s === first.s) || groups.some((_, o) => o !== gi && counts(o, first.p) && score(o, first.p) >= first.s)) return void left.push(gi)
      put(first.p, false, `${common(gi, first.p).map((w) => w.replace(/(\d)p(?=\d)/g, '$1.')).join(', ')} in both names, and ${g.pieces + g.missing} in both`)
    })
    for (const gi of left) {
      const g = groups[gi]
      const best = NAMELESS.test(g.name) ? [] : parts.map((_, p) => ({ p, s: score(gi, p) })).filter((x) => x.s >= 1.5 && free(x.p)).sort((a, b) => b.s - a.s || Number(counts(gi, b.p)) - Number(counts(gi, a.p)))
      const one = best[0] && (!best[1] || best[1].s < best[0].s || (counts(gi, best[0].p) && !counts(gi, best[1].p)))
      loose.push({ file: fi, name: g.name, bodies: g.bodies, pieces: g.pieces, volumeMm3: per(g.volume, g.pieces), maybe: one ? parts[best[0].p].itemId : null, named: !NAMELESS.test(g.name) })
    }
  }
  // Named ones first: a person can say what "Knuckle Foot" is, and seldom what "Body6" is.
  loose.sort((a, b) => Number(b.named) - Number(a.named) || new Decimal(b.volumeMm3).times(b.pieces).comparedTo(new Decimal(a.volumeMm3).times(a.pieces)))
  return { matches, loose, notes }
}
