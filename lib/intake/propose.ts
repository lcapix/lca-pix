/**
 * Step C2.8 (Shreya's option (b), 2026-11-17): the local model proposes a value the fixed rules could not read. Its
 * options are only strings printed on the document's own pages, of the value's type (dates and "N years", codes,
 * quantities with a unit, standards, figures on GWP rows, weights near the CAS number), taken from the same rows it is
 * shown as evidence. It picks one, says "none of these", or is unsure. The pick goes in the question that names the
 * value, with its page, and is never taken: the reading is the same with or without it. A pick not found printed on
 * its page is dropped. Narrowed in step C2.9 to the kinds in `PROPOSED`.
 */
import { allRows, type PdfText, type Row } from './pdf'
import type { OpenValue, Read } from './read'
import { parseDate, parsePrinted, quantityUnit, standardOf, weightOf } from './documents'

/** The model's typed choice for one open value: one of `options`, or null when it is unsure. */
export type Chooser = (open: OpenValue, question: string, evidence: string, options: string[]) => Promise<string | null>

/**
 * The kinds proposed (step C2.9, narrowed after the C2.8 bake-off): strings of a kind of their own. A GWP result and
 * the declared unit get no proposal: on the seen files every pick for them was a wrong figure from a page full of
 * numbers of the same shape (a grid factor, "GWP 100", the frame's mass).
 */
export const PROPOSED: ReadonlyArray<OpenValue['type']> = ['weight', 'code', 'date', 'validity', 'standard']

/** Lets the model say that no option is the value; never shown as a proposal. */
export const NONE = 'none of these'
/** The services take 4,000 characters of evidence and 50 options of at most 100 characters. */
const EVIDENCE = 3800
const MAX_OPTIONS = 40

const QUESTION: Record<OpenValue['type'], (o: OpenValue) => string> = {
  code: () => "Which printed code is this EPD's declaration number (its EPD or registration number)?",
  standard: () => 'Which printed standard does this EPD follow for its results (EN 15804 or ISO 21930)?',
  date: () => "Which printed date is this EPD's issue date (its date of issue or publication)?",
  validity: () => 'Until when is this EPD valid? Pick its printed end of validity (a date) or its printed period of validity (years).',
  unit: () => "Which printed quantity is this EPD's declared unit (the amount of product its results are given for)?",
  gwp: () => "Which printed figure is the product's A1-A3 global warming potential (GWP-total, or GWP where it is not split), in kg CO2-eq per declared unit?",
  weight: (o) => `Which printed weight (%) belongs to the ingredient with CAS number ${o.cas} in this safety data sheet's composition?`,
}

/** The rows each type is about, and how many rows either side are shown with them. */
const LABEL: Record<Exclude<OpenValue['type'], 'weight'>, { re: RegExp; around: number }> = {
  code: { re: /declaration|registration|EPD\s*(?:no|number|#)|\bEPD\b/i, around: 1 },
  standard: { re: /15804|21930|standard|\bPCR\b/i, around: 1 },
  date: { re: /issue|publi|\bdate\b|approv|valid/i, around: 1 },
  validity: { re: /valid|expir/i, around: 1 },
  unit: { re: /declared\s+unit|functional\s+unit|\bDU\b/i, around: 2 },
  gwp: { re: /global\s+warming|\bGWP\b|climate\s+change/i, around: 0 },
}
/** A results table's header: shown with the GWP rows so the model can tell the A1-A3 column from the others. */
const TABLE_HEAD = /\bA1\s*[-–]\s*A3\b|\bA1-3\b|\bA1\b.*\bA2\b.*\bA3\b|\bmodules?\b/i

const DATE = /\b\d{4}-\d{2}-\d{2}\b|\b\d{1,2}\.\d{1,2}\.\d{4}\b|\b[A-Za-z]{3,9}\.?\s+\d{1,2},?\s+\d{4}\b|\b\d{1,2}[\s-][A-Za-z]{3,9}[\s-]\d{4}\b|\b\d{1,2}\/\d{1,2}\/\d{4}\b/g
const YEARS = /\b\d{1,2}\s*years?\b/gi
const UNIT = /(?<![\w.])(?:(?:one|an?)\s+|\d+(?:[.,]\d+)?\s*)(?:metric\s+tons?|tonnes?|tons?|t|kilograms?|kg|m2|m²|square\s+met(?:er|re)s?|m3|m³|cubic\s+met(?:er|re)s?|pieces?|units?)\b/gi
const STANDARD = /EN\s*15804(?:\s*:\s*\d{4})?(?:\s*\+\s*A[12](?:\s*:\s*\d{4})?)?|ISO\s*21930(?:\s*:\s*\d{4})?/gi
const FIGURE = /(?<![A-Za-z\d.,])[-−–]?\d+(?:[.,]\d+)?(?:E[-+−]?\d+)?(?![\d])/gi
const WEIGHT = /(?<![A-Za-z\d.,])(?:(?:[<>≤≥]=?\s*)?\d+(?:[.,]\d+)?\s*%?\s*[-–]\s*(?:[<>≤≥]=?\s*)?\d+(?:[.,]\d+)?\s*%?|[<>≤≥]=?\s*\d+(?:[.,]\d+)?\s*%?|\d+(?:[.,]\d+)?\s*%)/g
/** CAS, EC and REACH registration numbers: never weights. */
const IDS = /\b\d{2,7}-\d{2,3}-\d\b|\b01-\d{10}-\d{2}(?:-\d{4})?\b/g

const squash = (s: string) => s.replace(/\s+/g, ' ').trim()

/** The strings of a type printed in a row: every option comes from here, so every option is printed. */
function printed(type: OpenValue['type'], text: string): string[] {
  const all = (re: RegExp, t = text) => [...t.matchAll(re)].map((m) => squash(m[0]))
  switch (type) {
    case 'date': return all(DATE).filter((d) => { const p = parseDate(d); return p !== null })
    case 'validity': return [...all(DATE).filter((d) => parseDate(d) !== null), ...all(YEARS)]
    case 'unit': return all(UNIT).filter((u) => quantityUnit(u) !== null)
    case 'standard': return all(STANDARD).filter((s) => standardOf(s) !== null)
    case 'gwp': return all(FIGURE).filter((f) => parsePrinted(f) != null)
    case 'weight': return all(WEIGHT, text.replace(IDS, ' ')).filter((w) => weightOf(w) !== undefined)
    case 'code': return text.split(/\s+/).map((t) => t.replace(/^[("'[]+|[)"',;:.\]]+$/g, ''))
      .filter((t) => t.length >= 3 && t.length <= 40 && /\d/.test(t) && !/^\d+[.,]\d{1,3}$/.test(t) && !/%$/.test(t) && parseDate(t) === null)
  }
}

/** The rows shown to the model: the label rows and their neighbours (for a weight, the rows around its CAS number). */
function evidenceRows(o: OpenValue, rows: Row[]): Row[] {
  const keep = new Set<number>()
  const near = (i: number, around: number) => {
    for (let j = i - around; j <= i + around; j++) if (rows[j] && rows[j].page === rows[i].page) keep.add(j)
  }
  if (o.type === 'weight') {
    rows.forEach((r, i) => {
      if (!o.cas || !r.text.includes(o.cas)) return
      near(i, 3)
      // The composition's header (its weight column) on the same page, above the ingredient.
      for (let j = i - 1; j >= 0 && rows[j].page === r.page; j--) if (/weight|\bwt\b|percent|concentration|content|%/i.test(rows[j].text)) { keep.add(j); break }
    })
  } else {
    const { re, around } = LABEL[o.type]
    rows.forEach((r, i) => {
      if (!re.test(r.text)) return
      near(i, around)
      if (o.type === 'gwp') rows.forEach((h, j) => { if (h.page === r.page && h.y < r.y && TABLE_HEAD.test(h.text)) keep.add(j) })
    })
  }
  return [...keep].sort((a, b) => a - b).map((i) => rows[i])
}

export interface ProposalLog {
  key: string
  cover: string
  /** How many printed strings were offered (0: none of the type was printed near its label; not asked). */
  options: number
  pick: string | null
  page: number | null
  /** The pick was not found printed on its page, so it was not shown. */
  dropped: boolean
}

/**
 * For each value the reader names but could not read, ask the model to pick among the strings of its type printed on
 * the document's pages, and show the pick in the question that names the value. Values, totals and lines are left as
 * they are.
 */
export async function proposeValues(doc: PdfText, read: Read, choose: Chooser): Promise<ProposalLog[]> {
  const rows = allRows(doc)
  const log: ProposalLog[] = []
  for (const o of (read.open ?? []).filter((x) => PROPOSED.includes(x.type))) {
    const shown: Row[] = []
    let length = 0
    for (const r of evidenceRows(o, rows)) {
      const line = `p${r.page}: ${squash(r.text)}`
      if (length + line.length + 1 > EVIDENCE) break
      shown.push(r)
      length += line.length + 1
    }
    const where = new Map<string, number>()
    for (const r of shown) {
      for (const s of printed(o.type, r.text)) if (!where.has(s) && s.length <= 100 && s !== NONE && s !== 'unsure') where.set(s, r.page)
    }
    const options = [...where.keys()].slice(0, MAX_OPTIONS)
    const entry: ProposalLog = { key: o.key, cover: o.cover, options: options.length, pick: null, page: null, dropped: false }
    log.push(entry)
    if (!options.length) continue
    let pick: string | null = null
    try {
      pick = await choose(o, QUESTION[o.type](o), shown.map((r) => `p${r.page}: ${squash(r.text)}`).join('\n'), [...options, NONE])
    } catch {
      pick = null
    }
    if (pick === null || pick === NONE) continue
    entry.pick = pick
    // The service's grammar holds the model to the list; an answer outside it is refused here as well.
    if (!options.includes(pick)) { entry.dropped = true; continue }
    entry.page = where.get(pick) ?? null
    // Checked against its page: the string the model picked is printed there, or it is not shown.
    const onPage = rows.some((r) => r.page === entry.page && squash(r.text).includes(pick!))
    if (!onPage) { entry.dropped = true; continue }
    const q = read.questions.find((x) => x.covers.includes(o.cover))
    if (!q) { entry.dropped = true; continue }
    q.proposals = { ...(q.proposals ?? {}), [o.cover]: { value: pick, reason: `printed on page ${entry.page}; the local model's pick, shown, not taken` } }
    if (!/local model proposes printed values/.test(q.reason)) q.reason = `${q.reason}; the local model proposes printed values for some of them (shown, not taken)`
  }
  return log
}
