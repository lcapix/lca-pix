/**
 * T3: the same small list saved the ways a company's programs save it reads the same: .xlsx, the older .xls, a .csv that
 * is a spreadsheet inside, Excel's "Unicode Text" (UTF-16), an older program's CSV (Windows-1252), and semicolons.
 */
import * as XLSX from 'xlsx'
import { describe, expect, it } from 'vitest'
import { toNumber, toTable } from '@/lib/intake/table'

const ROWS = [['Part No', 'Description', 'Qty', 'Price'], ['A-1', 'Cap 10 µF ±5%', '2', '0.1'], ['A-2', 'Crépine Ø8', '3', '0.25'], ['A-3', 'Nut', '1', '0.5']]
const book = (bookType: 'biff8' | 'xlsx') => {
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(ROWS), 'BOM')
  return XLSX.write(wb, { type: 'buffer', bookType }) as Buffer
}
const tabs = ROWS.map((r) => r.join('\t')).join('\r\n')
const FILES: Record<string, [string, Buffer]> = {
  'a spreadsheet': ['a.xlsx', book('xlsx')],
  'an older spreadsheet': ['a.xls', book('biff8')],
  'a spreadsheet named .csv': ['a.csv', book('xlsx')],
  'Unicode text': ['a.txt', Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(tabs, 'utf16le')])],
  'an older program\'s CSV': ['a.csv', Buffer.from(tabs, 'latin1')],
  'UTF-8 with its mark': ['a.csv', Buffer.from('\ufeff' + tabs)],
  'semicolons': ['a.csv', Buffer.from(ROWS.map((r) => r.join(';')).join('\n'))],
}

describe('one list, saved seven ways', () => {
  for (const [what, [name, buf]] of Object.entries(FILES)) it(what, () => {
    const t = toTable(buf, name)
    expect([t.headers, ...t.rows.map((r) => Object.values(r.cells))]).toEqual(ROWS)
  })
})

it('a decimal comma is a decimal, and a comma before three digits groups thousands', () => {
  expect(['0,8', '1,5', '12,50', '-0,25', '0,125', '1,500', '1,234.50', '$1,234', '1,23,456', '2,000,000'].map(toNumber))
    .toEqual([0.8, 1.5, 12.5, -0.25, 0.125, 1500, 1234.5, 1234, 123456, 2000000])
})
