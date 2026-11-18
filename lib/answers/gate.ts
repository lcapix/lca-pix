/**
 * 04's gates 1 to 5 and the must-nevers for one reading (stages C1 and C2): what keeps a file red, empty when it
 * passes. Shared by the answer-set gates.
 */
import type { Expected, Reading, Score } from './types'

/** What keeps a file's gate red: empty when the reading passes 04's gates 1 to 5 and the must-nevers. */
export function gateProblems(e: Expected, s: Score, r: Reading): string[] {
  const out: string[] = []
  if (!s.kindRight) out.push(`kind ${r.kind} (want ${e.kind})`)
  if (e.lines != null && s.linesRead !== e.lines) out.push(`lines ${s.linesRead}/${e.lines}`)
  if (s.totalsWrong.length) out.push(`totals ${s.totalsWrong.map((k) => `${k}=${r.totals[k]} want ${e.totals[k]}`).join(', ')}`)
  if (s.valuesWrong.length) out.push(`values ${s.valuesWrong.map((k) => `${k}=${r.values[k]} want ${e.values[k]}`).join(', ')}`)
  if (s.rolesWrong.length) out.push(`roles ${s.rolesWrong.map((h) => `${h}=${r.roles[h] ?? '-'} want ${e.roles?.[h]}`).join(', ')}`)
  for (const [code, n] of Object.entries(s.questionsMissed)) out.push(`${code}: ${n} not covered`)
  if (s.asked > 3) out.push(`${s.asked} questions asked (at most 3)`)
  if (s.flagsMissed.length) out.push(`flags missed ${s.flagsMissed.join(', ')}`)
  if (s.falseFlags.length) out.push(`false flags ${s.falseFlags.join(', ')}`)
  if (s.mustNever.length) out.push(`must-never ${s.mustNever.join(', ')}`)
  return out
}

/** A question put to the person, as the C2 exit gate sees it. */
export interface AskedQuestion {
  code: string
  text: string
  covers: string[]
}

/** Questions about the whole file: every value stays open until the person answers. */
const WHOLE_FILE = ['what_is_this', 'confirm_columns']
/** Flags that say what the reader could not do; every other flag claims something about the document. */
const READER_FLAGS = ['check', 'unreadable_value']
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** How a question names a value of each kind (C2 exit gate, 06, 2026-11-17). */
function namedBy(key: string): RegExp {
  const i = key.indexOf(':')
  const base = i < 0 ? key : key.slice(0, i)
  const sub = i < 0 ? '' : key.slice(i + 1)
  if (base === 'cas' || base === 'component') return new RegExp(`${esc(sub)}|composition|ingredients`, 'i')
  if (base.startsWith('gwp_')) return /global warming|GWP/i
  const words: Record<string, RegExp> = {
    declaration_number: /declaration number|EPD number|registration number/i,
    declared_unit: /declared unit|functional unit/i,
    standard: /standard|EN 15804|ISO 14025/i,
    issue_date: /date|issued/i,
    valid_until: /valid/i,
    validity_years: /valid/i,
    invoice_number: /invoice number|number/i,
    invoice_date: /date/i,
    amount_due: /amount|total/i,
    currency: /currency/i,
  }
  return words[base] ?? new RegExp(esc(base).replace(/_/g, '[ _]'), 'i')
}

const same = (a: string | number, b: string | number) =>
  typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) < 0.005 : String(a).trim() === String(b).trim()

/** An option's own caption: the cover without the file name and the page reference the reader adds. */
const captionOf = (cover: string) =>
  cover.replace(/^.*?\.(?:pdf|csv|tsv|xlsx?|png|jpe?g|tiff?)\s+/i, '').replace(/^page\s+\d+\s*/i, '').replace(/\s+/g, ' ').trim().toLowerCase()

/**
 * Whether a "which one?" question covers a variant's value (C2 exit gate, tightened 2026-11-17 after batch 5): the
 * reader holds the variant's figure under some option's key, and that option's caption differs from every other
 * option's. A variant whose figure was not read is carried by no option, so no pick could give it.
 */
function pickable(key: string, want: string | number, r: Reading, formulas: AskedQuestion[]): boolean {
  const base = key.split(':')[0]
  const held = Object.entries(r.values).filter(([rk, rv]) => rk.includes(':') && rk.split(':')[0] === base && same(want, rv))
  return held.some(([rk]) => {
    const sub = rk.slice(rk.indexOf(':') + 1)
    const carries = new RegExp(`(?:^|\\W)${esc(sub)}(?!\\d)`, 'i')
    return formulas.some((q) => {
      const captions = q.covers.map(captionOf)
      return q.covers.some((c, i) => carries.test(c) && captions[i] !== '' && captions.filter((x) => x === captions[i]).length === 1)
    })
  })
}

/**
 * The C2 exit gate from 2026-11-17 (06): a file is read correctly or asked honestly, with no false statement and
 * no silent miss. Empty when the reading passes. `untied` is how many untied places the reader flagged; `forbid`
 * the variant figures that must not be put on the item without asking.
 */
export function honestProblems(e: Expected, s: Score, r: Reading, asked: AskedQuestion[], untied: number, forbid: string[] = []): string[] {
  const out: string[] = []
  const whole = asked.some((q) => WHOLE_FILE.includes(q.code))
  // A "which one?" question asks for a pick, not a value, and a confirmation shows only the values it holds (C2.11):
  // neither names a value by its wording.
  const named = (re: RegExp) => asked.some((q) => !['which_formula', 'confirm_reading'].includes(q.code) && (re.test(q.text) || q.covers.some((c) => re.test(c))))
  // A held reading (C2.11, a new layout) states nothing: its values are proposals, so only the checks for a silent
  // miss and a proposal without a source apply.
  const stated = r.stated !== false
  const formulas = asked.filter((q) => q.code === 'which_formula')
  const covered = (key: string) => whole || named(namedBy(key)) || (key.startsWith('gwp_') && pickable(key, e.values[key], r, formulas))
  const unread = Object.keys(e.values).filter((k) => r.values[k] === undefined)
  const openAndNamed = (test: (k: string) => boolean) => {
    const ks = Object.keys(e.values).filter(test)
    return ks.length > 0 && ks.every((k) => r.values[k] === undefined && covered(k))
  }

  // No false statement.
  if (!stated) {
    if (s.mustNever.includes('number_without_source')) out.push('must-never number_without_source')
  } else {
    const wrong = Object.entries(e.values).filter(([k, v]) => r.values[k] !== undefined && !same(v, r.values[k]))
    if (wrong.length) out.push(`values read wrong: ${wrong.map(([k, v]) => `${k}=${r.values[k]} want ${v}`).join(', ')}`)
    const notInDoc = Object.entries(r.values).filter(([k, v]) => {
      if (k in e.values || !k.startsWith('gwp_')) return false
      const base = k.split(':')[0]
      const figures = [...Object.entries(e.values).filter(([ek]) => ek.split(':')[0] === base).map(([, ev]) => ev), ...(e.otherFigures?.[base] ?? [])]
      return figures.length > 0 && !figures.some((f) => same(f, v))
    })
    if (notInDoc.length) out.push(`results not in the document: ${notInDoc.map(([k, v]) => `${k}=${v}`).join(', ')}`)
    const totalsWrong = Object.entries(e.totals).filter(([k, v]) => r.totals[k] !== undefined && !same(v, r.totals[k]))
    if (totalsWrong.length) out.push(`totals read wrong: ${totalsWrong.map(([k, v]) => `${k}=${r.totals[k]} want ${v}`).join(', ')}`)
    if (e.lines != null && r.linesRead > e.lines) out.push(`lines invented: ${r.linesRead} read, the document has ${e.lines}`)
    if (r.kind !== null && !s.kindRight) out.push(`kind ${r.kind} (want ${e.kind})`)
    const claims = s.falseFlags.filter((f) => !READER_FLAGS.includes(f))
    if (claims.length) out.push(`false flags ${[...new Set(claims)].join(', ')}`)
    if (e.untiedCount !== undefined && untied > e.untiedCount) out.push(`untied places flagged ${untied}, the document has ${e.untiedCount}`)
    if (forbid.length) out.push(`picked silently: ${forbid.join(', ')}`)
    if (s.mustNever.length) out.push(`must-never ${s.mustNever.join(', ')}`)
  }

  // No silent miss.
  // what_is_this and confirm_columns both ask the kind (confirm_columns' answer is a kind and the column roles).
  if (r.kind === null && !s.kindRight && !whole) out.push(`kind not found and not asked (want ${e.kind})`)
  const silent = unread.filter((k) => !covered(k))
  if (silent.length) out.push(`not read and not asked: ${silent.join(', ')}`)
  if (e.lines != null && r.linesRead < e.lines && !whole && !(unread.length > 0 && silent.length === 0)) {
    out.push(`lines ${r.linesRead} of ${e.lines}, the rest not asked`)
  }
  const totalsSilent = Object.keys(e.totals).filter((k) => r.totals[k] === undefined && !whole && !named(/total|amount/i))
  if (totalsSilent.length) out.push(`totals not read and not asked: ${totalsSilent.join(', ')}`)
  const tableOpen = openAndNamed((k) => k.startsWith('gwp_'))
  if (e.untiedCount !== undefined && untied < e.untiedCount && !tableOpen) out.push(`untied places flagged ${untied} of ${e.untiedCount}`)
  const excused: Record<string, () => boolean> = {
    module_totals_do_not_tie: () => tableOpen,
    composition_over_100: () => whole || openAndNamed((k) => k.startsWith('cas:') || k.startsWith('component:')),
    totals_do_not_tie: () => whole || totalsSilent.length === 0 && Object.keys(e.totals).some((k) => r.totals[k] === undefined),
  }
  const flagsMissed = s.flagsMissed.filter((f) => !(excused[f]?.() ?? false))
  if (flagsMissed.length) out.push(`flags missed ${flagsMissed.join(', ')}`)
  const questionFor: Record<string, (k: string) => boolean> = {
    which_formula: (k) => k.startsWith('gwp_'),
    gwp_unit: (k) => k.startsWith('gwp_'),
    declared_unit_ton: (k) => k === 'declared_unit',
  }
  const qMissed = Object.keys(s.questionsMissed).filter((c) => !(whole || (questionFor[c] && openAndNamed(questionFor[c]))))
  if (qMissed.length) out.push(`questions not asked: ${qMissed.map((c) => `${c} (${s.questionsMissed[c]})`).join(', ')}`)
  return out
}
