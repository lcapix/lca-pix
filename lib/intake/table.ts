/**
 * Layer 2 of the intake (04-intake.md): a spreadsheet or CSV as one table, its
 * header row found from the content, and a profile of every column (what its
 * values look like), so roles can be proposed from the values and not only
 * from the header words. Every cell keeps its sheet and row.
 */
import * as XLSX from 'xlsx'

export interface Row {
  /** 1-based row in the sheet (the header is a row too). */
  row: number
  cells: Record<string, string>
  /** The section title the row sits under ("MAIN BOARD"), when the sheet has title rows. */
  section?: string
}

export interface Table {
  sheet: string
  headerRow: number
  /** Headers as written, trimmed; a blank header becomes "Column N". */
  headers: string[]
  rows: Row[]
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
  const t = v.trim().replace(/^\$\s?/, '').replace(/,/g, '')
  if (!t || !/^-?\d*\.?\d+$/.test(t)) return null
  return Number(t)
}

/** The rows of the first sheet that holds a table: every cell as the text it shows. */
export function readRows(buf: Buffer, name: string): { sheet: string; rows: string[][] } {
  const isCsv = /\.(csv|tsv|txt)$/i.test(name) || !(buf[0] === 0x50 && buf[1] === 0x4b)
  const wb = isCsv
    ? XLSX.read(buf.toString('utf8').replace(/^﻿/, ''), { type: 'string', raw: true })
    : XLSX.read(buf, { type: 'buffer', cellText: true, cellDates: false })
  for (const sheet of wb.SheetNames) {
    const ws = wb.Sheets[sheet]
    const rows = XLSX.utils.sheet_to_json<string[]>(ws, { header: 1, raw: false, defval: '', blankrows: true })
      .map((r) => r.map((c) => String(c ?? '').trim()))
    // A spreadsheet's number is read by its value, not by the rounding its format shows (C2.11: ERGOS's 146.84 shows
    // as 147); a date keeps the text it shows.
    if (!isCsv && ws['!ref']) {
      const at = XLSX.utils.decode_range(ws['!ref']).s
      for (let r = 0; r < rows.length; r++) for (let c = 0; c < rows[r].length; c++) {
        const cell = ws[XLSX.utils.encode_cell({ r: r + at.r, c: c + at.c })] as XLSX.CellObject | undefined
        if (cell?.t === 'n' && typeof cell.v === 'number' && !(cell.z && XLSX.SSF.is_date(cell.z))) rows[r][c] = String(cell.v)
      }
    }
    if (rows.some((r) => r.some((c) => c))) return { sheet, rows }
  }
  return { sheet: wb.SheetNames[0] ?? 'Sheet1', rows: [] }
}

/**
 * The header row: the first of the top ten whose filled cells are mostly words
 * (not numbers) and that is followed by a row of data. A row like
 * "Desk Combination, , Manufacture this product, 1.0" is data, not a header.
 */
export function findHeader(rows: string[][]): number {
  // As wide as the widest of the first 30 rows: a KiCad export (TK1) prints five two-cell metadata rows ("Source:",
  // "Date:") above its nine-column header, so the next five rows alone are no measure of the table's width.
  const widest = Math.max(...rows.slice(0, 30).map((r) => r.filter((c) => c).length), 1)
  for (let i = 0; i < Math.min(rows.length - 1, 10); i++) {
    const filled = rows[i].filter((c) => c)
    if (filled.length < 2) continue
    const words = filled.filter((c) => toNumber(c) === null).length
    const unique = new Set(filled.map((c) => c.toLowerCase())).size === filled.length
    if (words / filled.length >= 0.8 && unique && filled.length / widest >= 0.6) return i
  }
  return 0
}

/** A row holding one cell of words and nothing else: a section title ("MAIN BOARD", "CONNECTOR BOARD"). */
const titleOf = (r: string[] | undefined) => {
  const filled = (r ?? []).filter((c) => c)
  return filled.length === 1 && toNumber(filled[0]) === null && /[A-Za-z]/.test(filled[0]) ? filled[0] : null
}

/**
 * The sheet as a table. A sheet that holds several sections (an electronics BOM with one per board) has a title row
 * before each and may repeat its header row: titles become each row's section, repeated headers are not data.
 */
export function toTable(buf: Buffer, name: string): Table {
  const { sheet, rows } = readRows(buf, name)
  const h = findHeader(rows)
  const headers = (rows[h] ?? []).map((c, i) => c || `Column ${i + 1}`)
  const headerKey = (rows[h] ?? []).filter((c) => c).map((c) => c.toLowerCase())
  const isHeaderAgain = (r: string[]) => {
    const filled = r.filter((c) => c).map((c) => c.toLowerCase())
    return filled.length >= 2 && filled.every((c) => headerKey.includes(c))
  }
  let section = h > 0 ? titleOf(rows[h - 1]) ?? undefined : undefined
  const body: Row[] = []
  rows.slice(h + 1).forEach((r, i) => {
    if (!r.some((c) => c)) return
    const title = titleOf(r)
    if (title && headers.length > 2) { section = title; return }
    if (isHeaderAgain(r)) return
    body.push({ row: h + 2 + i, cells: Object.fromEntries(headers.map((hd, j) => [hd, r[j] ?? ''])), ...(section ? { section } : {}) })
  })
  return { sheet, headerRow: h + 1, headers, rows: body }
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
