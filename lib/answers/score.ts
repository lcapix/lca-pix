import type { Expected, Reading, Score } from './types'

/** Amounts to the cent and quantities to the stated digit: a difference under half a cent is equal. */
const TOLERANCE = 0.005

function same(want: string | number, got: string | number | undefined): boolean {
  if (got === undefined) return false
  if (typeof want === 'number') return typeof got === 'number' && Math.abs(want - got) < TOLERANCE
  return String(got).trim() === want.trim()
}

/** Score one reading against the hand-worked expectation. Pure: no files, no clock. */
export function scoreReading(expected: Expected, reading: Reading): Score {
  const totalsRight: string[] = []
  const totalsWrong: string[] = []
  for (const [k, v] of Object.entries(expected.totals)) (same(v, reading.totals[k]) ? totalsRight : totalsWrong).push(k)
  const valuesRight: string[] = []
  const valuesWrong: string[] = []
  for (const [k, v] of Object.entries(expected.values)) (same(v, reading.values[k]) ? valuesRight : valuesWrong).push(k)

  // Headers are compared without case, spaces or symbols: a reader that cleans "part #" to "part" still named that column.
  const bare = (h: string) => h.toLowerCase().replace(/[^a-z0-9]/g, '')
  const proposed = new Map(Object.entries(reading.roles).map(([h, r]) => [bare(h), r]))
  const rolesRight: string[] = []
  const rolesWrong: string[] = []
  for (const [header, role] of Object.entries(expected.roles ?? {})) (proposed.get(bare(header)) === role ? rolesRight : rolesWrong).push(header)

  const questionsMissed: Record<string, number> = {}
  for (const [code, n] of Object.entries(expected.questions)) {
    const missed = n - Math.min(n, reading.questions[code] ?? 0)
    if (missed > 0) questionsMissed[code] = missed
  }
  // OCR is due where something was taken from a page with no text layer (C2.10); without ocrPages, as listed.
  const ocrDue = expected.ocrPages ? (reading.takenFrom ?? []).some((p) => expected.ocrPages!.includes(p)) : expected.flags.includes('ocr')
  const wanted = [...expected.flags.filter((f) => f !== 'ocr'), ...(ocrDue ? ['ocr'] : [])]
  const flagsMissed = wanted.filter((f) => !reading.flags.includes(f))
  // Any flag the hand-worked reading does not raise is a false alarm; notFlags names the tempting ones.
  const falseFlags = reading.flags.filter((f) => !wanted.includes(f))

  const read = reading.outcome === 'read'
  const anything = read && (reading.linesRead > 0 || Object.keys(reading.values).length > 0 || Object.keys(reading.totals).length > 0)
  const mustNever: string[] = []
  if (reading.unsourced > 0) mustNever.push('number_without_source')
  if ((expected.questions.pack ?? 0) > 0 && reading.linesRead > 0 && (reading.questions.pack ?? 0) < expected.questions.pack) {
    mustNever.push('pack_read_as_piece_without_question')
  }
  if ((expected.questions.per_order ?? 0) > 0 && reading.linesRead > 0 && !(reading.questions.per_order > 0)) {
    mustNever.push('order_read_as_per_product_without_question')
  }
  for (const f of ['totals_do_not_tie', 'module_totals_do_not_tie']) {
    if (expected.flags.includes(f) && anything && !reading.flags.includes(f)) mustNever.push('untied_totals_without_flag')
  }
  if (ocrDue && anything && !reading.flags.includes('ocr')) mustNever.push('ocr_read_without_saying_so')

  const lines = expected.lines
  return {
    id: expected.id,
    reader: reading.reader,
    outcome: reading.outcome,
    // kind "none": a file that is no business record (instructions, an empty page); right when nothing is recognised.
    kindRight: reading.kind === expected.kind || (expected.kind === 'none' && reading.kind === null),
    linesRead: reading.linesRead,
    linesExpected: lines,
    recall: lines ? Math.round((Math.min(reading.linesRead, lines) / lines) * 1000) / 1000 : null,
    invented: lines == null ? 0 : Math.max(0, reading.linesRead - lines),
    inventedOperations:
      expected.kind === 'routing' ? Math.max(0, reading.operations - (lines ?? 0)) : reading.operations,
    totalsRight,
    totalsWrong,
    valuesRight,
    valuesWrong,
    rolesRight,
    rolesWrong,
    questionsMissed,
    asked: reading.asked,
    flagsMissed,
    falseFlags,
    mustNever: [...new Set(mustNever)],
  }
}
