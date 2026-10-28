import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { recognise } from '@/lib/books/recognise'

const ofx = readFileSync(path.join(process.cwd(), 'tests/fixtures/standards/ofx-2.0.1-stmtrs-example.xml'))

describe('recognise a file from its bytes', () => {
  it('names pdf, ofx, xml, csv and text', () => {
    expect(recognise(Buffer.from('%PDF-1.4\n')).kind).toBe('pdf')
    expect(recognise(ofx).kind).toBe('ofx')
    expect(recognise(Buffer.from('<?xml version="1.0"?><note/>')).kind).toBe('xml')
    expect(recognise(Buffer.from('field_name,field_name\r\naaa,bbb\r\n')).kind).toBe('csv')
    expect(recognise(Buffer.from('Kiln log\nfiring at 1200 C\n')).kind).toBe('text')
  })

  it('a zero byte in the head is not text', () => {
    expect(recognise(Buffer.from([0x00, 0x01, 0x02])).kind).toBe('other')
  })
})
