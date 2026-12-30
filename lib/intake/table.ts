/**
 * Layer 2 of the intake (04-intake.md): a spreadsheet or CSV as one table, its
 * header row found from the content, and a profile of every column (what its
 * values look like), so roles can be proposed from the values and not only
 * from the header words. Every cell keeps its sheet and row.
 */
import * as XLSX from 'xlsx'
import { isLeftOff } from './left-off'

export interface Row {
  /** 1-based row in the sheet (the header is a row too). */
  row: number
  cells: Record<string, string>
  /** The section title the row sits under ("MAIN BOARD"), when the sheet has title rows. */
  section?: string
  /** A name alone with a blank row above it and a line right below, as a group's title stands. */
  apart?: boolean
}

export interface Table {
  sheet: string
  headerRow: number
  /** Headers as written, trimmed; a blank header becomes "Column N". */
  headers: string[]
  rows: Row[]
  /** R5a: the words above the header row (a title, a note): a file that says it is simulated (D1) says so here. */
  preamble?: string[]
  /** Rows with one cell of words that name the rows below them, and how many rows each has below it (0: it titles nothing). */
  titles?: Array<{ row: number; text: string; rows: number }>
  /** Rows with one cell of words in the column of names, where titles have a column of their own: a parts list keeps them. */
  lone?: Row[]
  /** Rows of one cell that could be a title but have no line under them: a part with nothing beside it, or words. A person says which. */
  bare?: Row[]
  /** The heading for how many that comes a second time beside the first, with names of its own: two lists side by side. */
  beside?: string
  /** Rows with one cell filled, beside the names and not in their column: more words for the row above. */
  loose?: number[]
  /** Rows that only go on with the places of the line above ("C1, C2," then "C3, C4"), joined to it; `money` where one held figures too. */
  runOn?: Array<{ row: number; to: number; money?: true }>
  /** The column that holds only titles ("Section"), filled on the first row of each group or on a row of its own. */
  titleColumn?: string
  /** Several lists one under another on the sheet, each with its own title and its own headings. */
  lists?: Array<{ title: string; row: number }>
}

export interface ColumnProfile {
  header: string
  filled: number
  numeric: number
  integer: number
  /** Values written as money: a $ sign, or a number with exactly two decimals. */
  money: number
  fractionLt1: number
  url: number
  /** Codes like 3616-0014-0144, 399-9865-1-ND, FURN_0269. */
  code: number
  distinct: number
  meanLength: number
  samples: string[]
}

export const toNumber = (v: string | undefined): number | null => {
  if (v == null) return null
  // "0,8" and "12,50" are a decimal comma, as much of Europe writes it: never 8 and 1250. A comma before three digits
  // groups thousands.
  const u = v.trim().replace(/^\$\s?/, ''), t = /^-?(\d+,\d{1,2}|0,\d+)$/.test(u) ? u.replace(',', '.') : u.replace(/,/g, '')
  if (!t || !/^-?\d*\.?\d+$/.test(t)) return null
  return Number(t)
}

/** A date cell's value as YYYY-MM-DD (and its time when it has one), whatever format the sheet shows it in. */
const isoDate = (serial: number): string => {
  const p = XLSX.SSF.parse_date_code(serial)
  const pad = (n: number) => String(n).padStart(2, '0')
  const day = `${p.y}-${pad(p.m)}-${pad(p.d)}`
  return p.H || p.M || p.S ? `${day} ${pad(p.H)}:${pad(p.M)}:${pad(p.S)}` : day
}
const isDateCell = (cell: XLSX.CellObject | undefined) => cell?.t === 'n' && typeof cell.v === 'number' && !!cell.z && XLSX.SSF.is_date(cell.z as string)

/** A spreadsheet file by its first bytes, whatever its name ends in: .xlsx (a zip), or the older .xls. */
const isBook = (buf: Buffer) => {
  if (buf[0] === 0x50 && buf[1] === 0x4b) return true
  // The oldest .xls is the sheet's records alone, with no wrapper: it opens with a record that says which version it is.
  if (buf.length >= 8 && buf[0] === 0x09 && [0x00, 0x02, 0x04, 0x08].includes(buf[1]) && [0x04, 0x06, 0x08, 0x10].includes(buf[2]) && buf[3] === 0) return true
  if (buf.length < 8 || buf.readUInt32BE(0) !== 0xd0cf11e0) return false
  try { return XLSX.read(buf, { type: 'buffer', bookSheets: true }).SheetNames.length > 0 } catch { return false }
}
/** Why a spreadsheet file cannot be opened at all (a part of it is missing or damaged), in words; null when it opens. */
export function brokenBook(buf: Buffer, name: string): string | null {
  if (!isBook(buf)) return null
  try { XLSX.read(buf, { type: 'buffer' }); return null } catch {
    return `${name} could not be opened as a spreadsheet: a part of the file is missing or damaged. Nothing was read. Open it in the program that made it, save it again, and drop the new file.`
  }
}
/** A text file's words: UTF-8, else UTF-16 when its first two bytes say so (Excel's "Unicode Text"), else Windows-1252 (an
 *  older program's CSV, where a µ or a ° is one byte). */
export function textOf(buf: Buffer): string {
  const say = (label: string, fatal = false) => new TextDecoder(label, { fatal }).decode(buf)
  if (buf[0] === 0xff && buf[1] === 0xfe) return say('utf-16le')
  if (buf[0] === 0xfe && buf[1] === 0xff) return say('utf-16be')
  try { return say('utf-8', true) } catch { return say('windows-1252') }
}

/** A sheet whose range runs to the last row a sheet can have ("A1:IU65535"), cut to the cells that hold something. */
function trimmed(ws: XLSX.WorkSheet): XLSX.WorkSheet {
  if (!ws['!ref']) return ws
  const all = XLSX.utils.decode_range(ws['!ref'])
  if ((all.e.r - all.s.r) * (all.e.c - all.s.c) < 200_000) return ws
  let r = all.s.r, c = all.s.c
  for (const k of Object.keys(ws)) if (k[0] !== '!' && (ws[k] as XLSX.CellObject).v !== undefined && String((ws[k] as XLSX.CellObject).v).trim()) { const at = XLSX.utils.decode_cell(k); r = Math.max(r, at.r); c = Math.max(c, at.c) }
  return { ...ws, '!ref': XLSX.utils.encode_range(all.s, { r, c }) }
}

/** The sheets the file hides: a person who opens it does not see them. An .ods says so in the sheet's own style. */
function hiddenSheets(buf: Buffer, wb: XLSX.WorkBook): Set<string> {
  const out = new Set((wb.Workbook?.Sheets ?? []).flatMap((s, i) => (s?.Hidden ? [wb.SheetNames[i]] : [])))
  if (buf[0] !== 0x50 || buf[1] !== 0x4b) return out
  try {
    const xml = Buffer.from(XLSX.CFB.find(XLSX.CFB.read(buf, { type: 'buffer' }), 'content.xml')?.content as Uint8Array ?? []).toString('utf8')
    const off = new Set([...xml.matchAll(/<style:style\b[^>]*style:name="([^"]*)"[^>]*style:family="table"[^>]*>(?:(?!<\/style:style>)[\s\S])*?<style:table-properties\b[^>]*table:display="false"/g)].map((m) => m[1]))
    // The file's sheets stand in the order the reader names them.
    if (off.size) [...xml.matchAll(/<table:table\s[^>]*>/g)].forEach((m, i) => { if (wb.SheetNames[i] && off.has(m[0].match(/table:style-name="([^"]*)"/)?.[1] ?? '')) out.add(wb.SheetNames[i]) })
  } catch { /* no such part in the file: nothing is said to be hidden */ }
  return out
}

/**
 * What stands between a text file's columns, where the library's own guess is wrong. It takes the mark there is most of, so a
 * list set apart by tabs or semicolons whose names hold many commas ("Screw, M3, 10 mm, steel") was cut at the commas. The mark
 * that sets columns apart stands equally often on nearly every line; another is taken in its place only where that is plain.
 */
export function separatorOf(text: string): string | undefined {
  const bare = text.slice(0, 200_000).replace(/(^|[,;\t|\r\n])"(?:[^"]|"")*"(?=[,;\t|\r\n]|$)/g, '$1')
  const lines = bare.split(/\r\n|\r|\n/).filter((l) => l.trim()).slice(0, 400)
  if (/^sep=/i.test(text) || lines.length < 3) return undefined
  const marks = [',', '\t', ';', '|'].map((mark) => {
    const times = new Map<number, number>()
    let all = 0
    for (const l of lines) { const n = l.split(mark).length - 1; all += n; if (n) times.set(n, (times.get(n) ?? 0) + 1) }
    return { mark, all, even: Math.max(0, ...times.values()) / lines.length }
  })
  const most = marks.reduce((a, x) => (x.all > a.all ? x : a)), best = marks.reduce((a, x) => (x.even > a.even ? x : a))
  return best.mark !== most.mark && best.even >= 0.7 && best.even - most.even >= 0.15 ? best.mark : undefined
}

/** The rows of the first sheet that holds a table: every cell as the text it shows (a number by its value, a date as ISO). */
export function readRows(buf: Buffer, name: string): { sheet: string; rows: string[][] } {
  const isCsv = !isBook(buf), text = isCsv ? textOf(buf) : ''
  const wb = isCsv
    ? XLSX.read(text, { type: 'string', raw: true, FS: separatorOf(text) })
    : XLSX.read(buf, { type: 'buffer', cellText: true, cellDates: false, cellNF: true })
  const hidden = isCsv ? new Set<string>() : hiddenSheets(buf, wb)
  for (const sheet of [...wb.SheetNames.filter((n) => !hidden.has(n)), ...hidden]) {
    const ws = trimmed(wb.Sheets[sheet])
    const rows = XLSX.utils.sheet_to_json<string[]>(ws, { header: 1, raw: false, defval: '', blankrows: true })
      .map((r) => r.map((c) => String(c ?? '').trim()))
    // A spreadsheet's number is read by its value, not by the rounding its format shows (C2.11: ERGOS's 146.84 shows
    // as 147); a date by its value too, as ISO (Excel keeps a date as a number with a date format: read without its
    // format, 28 Oct 2026 09:19 came through as 46323.39).
    if (!isCsv && ws['!ref']) {
      const at = XLSX.utils.decode_range(ws['!ref']).s
      for (let r = 0; r < rows.length; r++) for (let c = 0; c < rows[r].length; c++) {
        const cell = ws[XLSX.utils.encode_cell({ r: r + at.r, c: c + at.c })] as XLSX.CellObject | undefined
        if (isDateCell(cell)) rows[r][c] = isoDate(cell!.v as number)
        else if (cell?.t === 'n' && typeof cell.v === 'number') rows[r][c] = String(cell.v)
      }
      // A sheet whose first rows are blank starts below row 1: they are put back, so each row keeps the number a person sees.
      rows.unshift(...Array.from({ length: at.r }, () => []))
    }
    if (rows.some((r) => r.some((c) => c))) return { sheet, rows }
  }
  return { sheet: wb.SheetNames[0] ?? 'Sheet1', rows: [] }
}

/** A cell as readRows reads it: a date as ISO, a number by its value, anything else as the text it shows. */
const cellText = (cell: XLSX.CellObject | undefined): string =>
  !cell ? '' : isDateCell(cell) ? isoDate(cell.v as number) : cell.t === 'n' && typeof cell.v === 'number' ? String(cell.v) : String(cell.w ?? cell.v ?? '').trim()
const csvCell = (v: string) => (/[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)

/**
 * A workbook's tabs that hold a table (a header and at least one line), each as its own CSV: every value as readRows
 * reads it, at the sheet's own row numbers (the CSV starts at row 1 whatever the sheet's range), so a line's reference
 * names the row a person sees in the workbook. Null for a CSV, a workbook with one such tab, or the DOE ITAC workbook
 * (read whole by its own reader).
 */
export function workbookTabs(buf: Buffer, name: string): Array<{ sheet: string; csv: string; hidden: boolean }> | null {
  if (!isBook(buf)) return null
  let wb: XLSX.WorkBook
  try { wb = XLSX.read(buf, { type: 'buffer', cellText: true, cellDates: false, cellNF: true }) } catch { return null }
  if (wb.SheetNames.includes('ASSESS') && wb.SheetNames.includes('RECC')) return null
  const hidden = hiddenSheets(buf, wb)
  const tabs: Array<{ sheet: string; csv: string; hidden: boolean }> = []
  for (const sheet of wb.SheetNames) {
    if (!wb.Sheets[sheet]?.['!ref']) continue
    const ws = trimmed(wb.Sheets[sheet])
    const end = XLSX.utils.decode_range(ws['!ref']!).e
    const rows: string[][] = []
    for (let r = 0; r <= end.r; r++) {
      const row: string[] = []
      for (let c = 0; c <= end.c; c++) row.push(cellText(ws[XLSX.utils.encode_cell({ r, c })] as XLSX.CellObject | undefined))
      rows.push(row)
    }
    if (rows.filter((r) => r.filter((c) => c).length >= 2).length < 2) continue
    tabs.push({ sheet, hidden: hidden.has(sheet), csv: rows.map((r) => r.map(csvCell).join(',')).join('\n') + '\n' })
  }
  return tabs.length >= 2 ? tabs : null
}

/**
 * The header row: the first of the top ten whose filled cells are mostly words
 * (not numbers) and that is followed by a row of data. A row like
 * "Desk Combination, , Manufacture this product, 1.0" is data, not a header.
 */
const HEADINGS = /^(ref(erence)?s?|ref\.? ?des|designators?|values?|desc(ription)?|parts?|components?|items?|names?|labels?|materials?|manufacturer|mfr|mpn|suppliers?|vendors?|sources?|footprint|package|units?|(unit |total |line )?(price|cost)|notes?|comments?|remarks?|part[- ]?(no|nr|num(ber|mer)?)|partnum+er|teil\w*|artikel\w*|bezeichnung|benennung|na[a]?m|nombre|nome|nom|descripci[oó]n|descri[cç][aã]o|omschrijving|materia+l|piezas?|pe[cç]as?|pi[eè]ces?|composants?|componentes?|hersteller|lieferant|local|location)\b|^(型号|名称|品名|物料|元件|零件|规格|单价|备注|类目)/i
const COUNTS = /\b(qty|quantity|quantities|quantidade|cantidad|anzahl|menge|aantal|antal|quantit[eéà])(?![\p{L}])|^(数量|個数|用量)/iu
/** A row of a parts list's own headings: how many, beside two more. Two of them may share a word ("Price", "Price"). */
const listHeadings = (r: string[]) => {
  const filled = r.filter((c) => c)
  return filled.length >= 3 && filled.every((c) => c.length <= 60 && toNumber(c) === null) && filled.some((c) => COUNTS.test(c)) && filled.filter((c) => HEADINGS.test(c)).length >= 2
}

/** Whether the rows under a heading for how many hold numbers there, most of them: then the row is a list's headings indeed. */
function countsBelow(rows: string[][], i: number): boolean {
  const c = rows[i].findIndex((x) => COUNTS.test(x)), next = rows.slice(i + 1, i + 13).filter((r) => r.filter((x) => x).length > 1)
  return c >= 0 && next.length >= 2 && next.filter((r) => /^[x~<]? ?\d/i.test(r[c] ?? '')).length >= next.length / 2
}
/** Headings with one word this reader knows beside how many, where numbers stand below: a list in another tongue, or a short one. */
const oneHeading = (rows: string[][], i: number) => {
  const filled = rows[i].filter((c) => c)
  return filled.length >= 2 && filled.every((c) => c.length <= 60 && toNumber(c) === null) && filled.some((c) => HEADINGS.test(c) && !COUNTS.test(c)) && countsBelow(rows, i)
}

/**
 * The headings of a wide sheet (a car's list has 267 columns): some stand twice, some are a sentence, and many break over
 * lines, so none of the rules above knows them. How many, over numbers, beside three or more headings a parts list has.
 */
const wideHeadings = (rows: string[][], i: number) => {
  const filled = rows[i].filter((c) => c).map((c) => c.replace(/\s+/g, ' '))
  return filled.length >= 20 && filled.filter((c) => toNumber(c) === null).length >= 0.9 * filled.length && filled.filter((c) => c.length <= 60).length >= 0.8 * filled.length &&
    filled.some((c) => COUNTS.test(c)) && filled.filter((c) => HEADINGS.test(c)).length >= 3 && countsBelow(rows, i)
}

export function findHeader(rows: string[][]): number {
  const from = Math.max(rows.findIndex((r) => r.some((c) => c)), 0), top = Math.min(rows.length - 1, from + 10)
  const first = firstHeader(rows, from, top)
  // A row of group words ("Shop A", "Shop B") can stand above the headings themselves: the row that says how many is theirs.
  if (first !== null && (listHeadings(rows[first]) || rows[first].some((c) => COUNTS.test(c)))) return first
  for (let i = (first ?? from - 1) + 1; i < top; i++) if (listHeadings(rows[i]) || oneHeading(rows, i) || wideHeadings(rows, i)) return i
  // A page of words can stand above the list (what it is for, how to buy): its headings are looked for further down.
  for (let i = top; i < Math.min(rows.length - 1, from + 40); i++) if (listHeadings(rows[i]) && countsBelow(rows, i)) return i
  return first ?? from
}
function firstHeader(rows: string[][], from: number, top: number): number | null {
  // As wide as the widest of the first 30 rows: a KiCad export (TK1) prints five two-cell metadata rows ("Source:",
  // "Date:") above its nine-column header, so the next five rows alone are no measure of the table's width.
  const widest = Math.max(...rows.slice(from, from + 30).map((r) => r.filter((c) => c).length), 1)
  for (let i = from; i < top; i++) {
    const filled = rows[i].filter((c) => c)
    if (filled.length < 2) continue
    const words = filled.filter((c) => toNumber(c) === null).length
    const unique = new Set(filled.map((c) => c.toLowerCase())).size === filled.length
    if (words / filled.length >= 0.8 && unique && filled.length / widest >= 0.6) return i
  }
  return null
}

/** What the first list on a sheet is called when it has no title and the ones below it have. */
export const FIRST_LIST = 'the first list'
/** A row holding one cell of words and nothing else: a section title ("MAIN BOARD", "CONNECTOR BOARD"). */
const titleOf = (r: string[] | undefined) => {
  const filled = (r ?? []).filter((c) => c)
  return filled.length === 1 && toNumber(filled[0]) === null && /[A-Za-z]/.test(filled[0]) ? filled[0] : null
}

/** Places on a board and nothing else: "C1, C2,", "R1-R4". */
const PLACES = /^[,; ]*[A-Z]{1,5}\d{1,5}[A-Z]?(?:[,;\s-]+[A-Z]{1,5}\d{1,5}[A-Z]?)*[,; ]*$/
/** The letters its places begin with: "C1, C2, R4" is C and R. */
const kinds = (s: string) => [...new Set(s.match(/[A-Z]+(?=\d)/g) ?? [])]
/**
 * A drawing program wraps a line's long list of places onto the rows under it: "C1, C2," with the amount, then "C3, C4" with
 * nothing before it and no amount. Such a row is joined to the line it goes on with, and is no line and no title.
 */
function joinRunOn(rows: string[][], h: number): NonNullable<Table['runOn']> {
  const count = (rows[h] ?? []).findIndex((c) => COUNTS.test(c)), out: NonNullable<Table['runOn']> = []
  let line = -1
  for (let i = h + 1; i < rows.length; i++) {
    const c = rows[i].findIndex((x) => x)
    if (c < 0) { line = -1; continue }
    // Alone on its row it goes on with whichever cell of the line stopped at a comma: a wrapped export can start in another column.
    const alone = rows[i].filter((x) => x).length === 1, open = alone && line >= 0 ? rows[line].flatMap((x, j) => (PLACES.test(x) && /[,;]\s*$/.test(x) ? [j] : [])) : []
    const at = open.length === 1 && !PLACES.test(rows[line][c] ?? '') && kinds(rows[i][c]).every((k) => kinds(rows[line][open[0]]).includes(k)) ? open[0] : c, above = line >= 0 ? rows[line][at] ?? '' : ''
    if (above && PLACES.test(rows[i][c]) && !(count >= 0 && rows[i][count]) && !rows[i].some((x, j) => j !== c && /\p{L}/u.test(x)) && PLACES.test(above) && (/[,;]\s*$/.test(above) || /^[,;]/.test(rows[i][c]))) {
      rows[line][at] = `${above.trim()} ${rows[i][c].trim()}`
      out.push({ row: i + 1, to: line + 1, ...(rows[i].some((x, j) => j !== c && (toNumber(x) ?? 0) !== 0) ? { money: true as const } : {}) })
      rows[i] = []
      continue
    }
    line = i
  }
  return out
}

/**
 * The sheet as a table. A sheet that holds several sections (an electronics BOM with one per board) has a title row
 * before each and may repeat its header row: titles become each row's section, repeated headers are not data.
 */
/**
 * A wide sheet that puts a mark in every cell nobody filled ("-----", "*"): those cells are blank, or a column of marks
 * would be taken for one that says something. Only where such marks stand all over it: on a small list a "-" is left as it is.
 */
function withoutMarks(rows: string[][], h: number): string[][] {
  if ((rows[h] ?? []).filter((c) => c).length < 20) return rows
  const mark = (c: string) => c.length <= 12 && !/[\p{L}\p{N}]/u.test(c), at = new Set<number>()
  let filled = 0, marks = 0
  for (const r of rows.slice(h + 1)) r.forEach((c, i) => { if (!c) return; filled++; if (mark(c)) { marks++; at.add(i) } })
  return marks >= 0.2 * filled && at.size >= 10 ? rows.map((r, i) => (i <= h ? r : r.map((c) => (c && mark(c) ? '' : c)))) : rows
}

export function toTable(buf: Buffer, name: string): Table {
  const read = readRows(buf, name), sheet = read.sheet, h = findHeader(read.rows), rows = withoutMarks(read.rows, h)
  const runOn = joinRunOn(rows, h), wrapped = new Set(runOn.map((x) => x.row))
  // T3: two columns under one header keep their own values: the second is "Total Cost (2)". Before, the later column
  // wrote over the earlier one, so a parts list's line totals were lost to an empty column of the same name.
  const times = new Map<string, number>()
  const headers = (rows[h] ?? []).map((c, i) => c || `Column ${i + 1}`).map((c) => {
    times.set(c, (times.get(c) ?? 0) + 1)
    return times.get(c) === 1 ? c : `${c} (${times.get(c)})`
  })
  // Two lists side by side: the heading for how many twice in the same words, each over numbers, with a heading for names between.
  const counts = (rows[h] ?? []).flatMap((c, i) => (COUNTS.test(c) ? [i] : [])), at2 = counts.length === 2 && rows[h][counts[0]].toLowerCase() === rows[h][counts[1]].toLowerCase() &&
    rows[h].slice(counts[0] + 1, counts[1]).some((c) => HEADINGS.test(c)) && counts.every((c) => rows.slice(h + 1).filter((r) => toNumber(r[c] ?? '') !== null).length >= 3) ? headers[counts[1]] : undefined
  /** Where each column's cells go once headings further down stand in other columns than the first ones did. */
  let place: Array<string | undefined> | null = null
  const headerKey = (rows[h] ?? []).filter((c) => c).map((c) => c.toLowerCase())
  const isHeaderAgain = (r: string[]) => {
    const filled = r.filter((c) => c).map((c) => c.toLowerCase())
    // Every cell a heading, or three that stand under the very heading they repeat: the same list's headings in other words.
    return filled.length >= 2 && (filled.every((c) => headerKey.includes(c)) || r.filter((c, i) => c && c.toLowerCase() === (rows[h]?.[i] ?? '').toLowerCase()).length >= 3)
  }
  let section = h > 0 ? titleOf(rows[h - 1]) ?? undefined : undefined
  /** Headings again, with how many in another column: the lines below are read by these, and their cells kept under the first ones. */
  const moves = (i: number): boolean => {
    const r = rows[i], n = r.findIndex((c) => COUNTS.test(c)), first = (rows[h] ?? []).findIndex((c) => COUNTS.test(c))
    return !at2 && headers.length > 2 && n >= 0 && first >= 0 && n !== first && (listHeadings(r) || oneHeading(rows, i)) && countsBelow(rows, i)
  }
  const placed = (r: string[]): Array<string | undefined> => {
    const taken = new Set<string>(), base = rows[h] ?? [], own = (c: string) => HEADINGS.test(c) && !COUNTS.test(c), firstName = headers[base.findIndex(own)], name = r.findIndex(own)
    const same = r.map((c) => (!c ? undefined : COUNTS.test(c) ? headers[base.findIndex((x) => COUNTS.test(x))] : headers[base.findIndex((x) => x.toLowerCase() === c.toLowerCase())]))
    if (name >= 0 && firstName && !same.includes(firstName)) same[name] = firstName
    return r.map((c, j) => {
      const to = same[j]
      if (to && !taken.has(to)) { taken.add(to); return to }
      if (!c) return undefined
      let hd = c
      for (let k = 2; headers.includes(hd); k++) hd = `${c} (${k})`
      headers.push(hd)
      return hd
    })
  }
  const width = headers.length
  const { kindOf, under, own, begins } = titleRules(rows.slice(h + 1).filter((r, i) => r.some((c) => c) && !isHeaderAgain(r) && !moves(h + 1 + i)), headers.length, !!section)
  const body: Row[] = [], lone: Row[] = [], loose: number[] = [], heads = new Set<number>(), titles: NonNullable<Table['titles']> = []
  const lists: NonNullable<Table['lists']> = section ? [{ title: section, row: h + 1 }] : []
  if (section) titles.push({ row: h, text: section, rows: 0 })
  rows.slice(h + 1).forEach((r, i) => {
    if (!r.some((c) => c)) return
    // A list of two columns that opens with a name alone names its groups so ("Y Axis", then its parts).
    const row = h + 2 + i, kind = width > 2 || begins ? kindOf(r) : null, words = titleOf(r)
    // Under a title for what is not fitted, the next name alone in its column is the title that ends it.
    const as = words && kind !== 'loose' && (isLeftOff(words) || (kind === 'part' && section && isLeftOff(section))) ? 'title' : kind
    if (as === 'title') { section = titleOf(r)!; titles.push({ row, text: section, rows: 0 }); return }
    if (as === 'loose') { loose.push(row); return }
    if (moves(h + 1 + i) || isHeaderAgain(r)) {
      heads.add(row)
      place = moves(h + 1 + i) ? placed(r) : null
      // The title of a list can share its row with a number ("3D printed parts | 30"): right above headings it is no line.
      const above = body[body.length - 1], said = above && above.row === row - 1 ? headers.filter((x) => above.cells[x]) : []
      if (said.length && said.length <= 2 && toNumber(above.cells[said[0]]) === null && !said.some((x) => COUNTS.test(x))) {
        body.pop(); if (titles.length) titles[titles.length - 1].rows--
        section = above.cells[said[0]]; titles.push({ row: above.row, text: section, rows: 0 })
      }
      // Its own headings again, right under a title of its own: another list on the same sheet, not a page's repeated head.
      const last = titles[titles.length - 1]
      if (last && last.rows === 0 && last.text === section && section) lists.push({ title: lists.some((x) => x.title === section) ? `${section} (row ${last.row})` : section, row })
      return
    }
    const named = under(r)
    if (named) { section = named; titles.push({ row, text: named, rows: 0 }) }
    const here = place, one: Row = { row, cells: Object.fromEntries(here ? [...headers.map((hd) => [hd, '']), ...r.flatMap((c, j) => (here[j] && c ? [[here[j]!, c]] : []))] : headers.map((hd, j) => [hd, j < width ? r[j] ?? '' : ''])), ...(section ? { section } : {}) }
    if (as === 'part') {
      if (!(rows[h + i] ?? []).some((c) => c) && !wrapped.has(row - 1) && (rows[h + 2 + i] ?? []).filter((c) => c).length > 1) one.apart = true
      lone.push(one)
      return
    }
    body.push(one)
    // A total under a name with no lines of its own is no line of it.
    if (titles.length && !r.some((c) => /^\W*(sub-? ?|grand )?totals?\W*$/i.test(c))) titles[titles.length - 1].rows++
  })
  // Headings added further down are on every line, blank where they are not its own.
  if (headers.length > width) for (const r of [...body, ...lone]) for (const x of headers) r.cells[x] ??= ''
  // A title that titles nothing: not one over headings, over another title that has lines, or a total's word.
  const bare: Row[] = titles.flatMap((x, i) => {
    const next = titles[i + 1]
    if (x.rows > 0 || x.row <= h || isLeftOff(x.text) || heads.has(x.row + 1) || /^\W*(sub-?|grand )?totals?\b/i.test(x.text) || /:$/.test(x.text) || x.text.length > 80 || (next && next.rows > 0 && rows.slice(x.row, next.row - 1).every((r) => !r.some((c) => c)))) return []
    const c = (rows[x.row - 1] ?? []).findIndex((v) => v)
    return [{ row: x.row, cells: Object.fromEntries(headers.map((hd, j) => [hd, j === c ? x.text : ''])) }]
  })
  // Another list further down, under its own title and headings, and the first with no title of its own: it is one of them.
  if (lists.length && lists[0].row !== h + 1) lists.unshift({ title: FIRST_LIST, row: h + 1 })
  // The only title, and over the headings: the list's own name, not a group some of its lines are in.
  if (titles.length === 1 && titles[0].row <= h) { for (const r of [...body, ...lone]) delete r.section; titles.length = 0 }
  const preamble = rows.slice(0, h).map((r) => r.filter((c) => c).join(' ').trim()).filter(Boolean)
  return {
    sheet, headerRow: h + 1, headers, rows: body, ...(preamble.length ? { preamble } : {}), ...(titles.length ? { titles } : {}), ...(lone.length ? { lone } : {}), ...(bare.length ? { bare } : {}), ...(at2 ? { beside: at2 } : {}),
    ...(loose.length ? { loose } : {}), ...(runOn.length ? { runOn } : {}), ...(own !== undefined && titles.length ? { titleColumn: headers[own] } : {}), ...(lists.length > 1 && lists[0].row === h + 1 ? { lists } : {}),
  }
}

/**
 * What a row with one cell of words is. Its column says: titles stand at or before the column of names, and where titles
 * have a column of their own ("Section", filled on a few rows only), one word in the column of names is a part whose amount
 * was left out, never a title. A title can also share its row with the first part below it, in that same column.
 */
function titleRules(rows: string[][], width: number, titled: boolean) {
  const alone = (r: string[]) => (titleOf(r) ? r.findIndex((c) => c) : -1)
  const full = rows.filter((r) => r.filter((c) => c).length > 1)
  const words = (c: number) => full.filter((r) => r[c] && toNumber(r[c]) === null)
  const share = (c: number) => words(c).length / Math.max(full.length, 1)
  /** The first column that says something in words on most rows: the names, or the marks on a drawing. */
  const names = Array.from({ length: width }, (_, c) => c).find((c) => share(c) >= 0.6) ?? 0
  const at = rows.map(alone).filter((c) => c >= 0)
  /** Titles' own column, before the names. With no title alone in it, its first row must hold one and no two may be the same. */
  const own = Array.from({ length: names }, (_, c) => c).find((c) => {
    const said = words(c).map((r) => r[c])
    if (share(c) >= 0.3) return false
    return at.includes(c) || (said.length >= (width >= 20 ? Math.max(2, full.length / 100) : 2) && new Set(said).size === said.length && !!full[0]?.[c] && toNumber(full[0][c]) === null && !at.some((x) => x < names))
  })
  const shouted = (s: string) => /[A-Z]{3}/.test(s) && s === s.toUpperCase() || /:$/.test(s)
  // A list that begins with parts under no title has no titles, unless a later one is written as one (in capitals, or "Frame:").
  const begins = titled || (rows.length > 0 && alone(rows[0]) >= 0)
  return {
    own,
    /** The list opens with a name alone, under no title above its headings. */
    begins: !titled && begins && full.length >= 3,
    kindOf(r: string[]): 'title' | 'part' | 'loose' | null {
      const c = alone(r)
      if (c < 0) return null
      if (c > names) return 'loose'
      if (c === names && (own !== undefined || (!begins && !shouted(r[c])))) return 'part'
      return 'title'
    },
    under: (r: string[]) => (own !== undefined && alone(r) < 0 && r[own] && toNumber(r[own]) === null ? r[own] : null),
  }
}

export function profile(table: Table): ColumnProfile[] {
  return table.headers.map((header) => {
    const vals = table.rows.map((r) => r.cells[header]).filter((v) => v !== '')
    const nums = vals.map(toNumber)
    return {
      header,
      filled: vals.length,
      numeric: nums.filter((n) => n !== null).length,
      integer: nums.filter((n) => n !== null && Number.isInteger(n)).length,
      money: vals.filter((v) => /^\$/.test(v) || /^-?\d[\d,]*\.\d{2}$/.test(v)).length,
      fractionLt1: nums.filter((n) => n !== null && n > 0 && n < 1).length,
      url: vals.filter((v) => /^https?:\/\//i.test(v)).length,
      code: vals.filter((v) => /^[A-Z0-9]{2,}[A-Z0-9_]*([-_][A-Z0-9]+){1,}$/i.test(v) && /\d/.test(v) && !/\s/.test(v)).length,
      distinct: new Set(vals).size,
      meanLength: vals.length ? vals.reduce((a, v) => a + v.length, 0) / vals.length : 0,
      samples: vals.slice(0, 3),
    }
  })
}

/** A short key for a header row: the same layout gives the same key, whatever its rows hold. */
export function layoutKey(headers: string[]): string {
  return headers.map((h) => h.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()).join('|')
}
