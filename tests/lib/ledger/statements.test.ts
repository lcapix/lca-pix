// The statement reader's pieces, on published examples: RFC 4180's own CSV
// examples (section 2) for the tokenizer, and the OFX specification's
// statement (tests/fixtures/standards) for dates, amounts and keys.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { csvRows, dedupeKeys, ofxDate, parseCsv, parseOfx } from '@/lib/ledger/statements'
import { BooksError } from '@/lib/ledger/books'

const OFX = readFileSync(path.join(process.cwd(), 'tests', 'fixtures', 'standards', 'ofx-2.0.1-stmtrs-example.xml'), 'utf8')

describe('csvRows (RFC 4180 section 2 examples)', () => {
  it('a header and records, CRLF or LF', () => {
    expect(csvRows('field_name,field_name,field_name\r\naaa,bbb,ccc\r\nzzz,yyy,xxx\r\n')).toEqual([
      ['field_name', 'field_name', 'field_name'],
      ['aaa', 'bbb', 'ccc'],
      ['zzz', 'yyy', 'xxx'],
    ])
  })
  it('quoted fields, a line break inside one, and a doubled quote', () => {
    expect(csvRows('"aaa","b\r\nbb","ccc"\r\nzzz,yyy,xxx')).toEqual([['aaa', 'b\r\nbb', 'ccc'], ['zzz', 'yyy', 'xxx']])
    expect(csvRows('"aaa","b""bb","ccc"')).toEqual([['aaa', 'b"bb', 'ccc']])
  })
})

describe('parseCsv refuses what it cannot read', () => {
  const rfc = 'field_name,field_name,field_name\r\naaa,bbb,ccc\r\n'
  it('a column the file does not have; a date not in the named format', () => {
    expect(() => parseCsv(rfc, { date: 'Date', amount: 'Amount', date_format: 'YYYY-MM-DD' })).toThrow(/no column "Date"/)
    expect(() => parseCsv(rfc, { date: 'field_name', amount: 'field_name', date_format: 'MM/DD/YYYY' })).toThrow(/Row 2: the date "aaa" is not MM\/DD\/YYYY/)
  })
  it('neither an amount column nor both money columns', () => {
    expect(() => parseCsv(rfc, { date: 'field_name', debit: 'field_name', date_format: 'YYYY-MM-DD' })).toThrow(BooksError)
  })
})

describe('OFX', () => {
  it('dates with and without time', () => {
    expect(ofxDate('19991004')).toBe('1999-10-04')
    expect(ofxDate('199910291120')).toBe('1999-10-29')
    expect(ofxDate('20250131120000.000[-5:EST]')).toBe('2025-01-31')
    expect(ofxDate(null)).toBeNull()
  })
  it('not a statement', () => {
    expect(() => parseOfx('<OFX><SIGNONMSGSRSV1></SIGNONMSGSRSV1></OFX>')).toThrow(/not an OFX bank statement/)
  })
  it("keys: the bank's FITID when it gives one", () => {
    expect(dedupeKeys(parseOfx(OFX).transactions)).toEqual(['fitid:00002', 'fitid:00003'])
  })
  it('without a FITID, a hash of the fields and the place among identical lines (two identical lines stay two)', () => {
    const [t] = parseOfx(OFX).transactions.map((x) => ({ ...x, fitid: null }))
    const keys = dedupeKeys([t, t])
    expect(keys[0]).toMatch(/^hash:[0-9a-f]{64}$/)
    expect(keys[0]).not.toBe(keys[1])
    expect(dedupeKeys([t, t])).toEqual(keys)
  })
})
