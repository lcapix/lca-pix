// The ZIP writer (lib/exports/zip.ts) read back by the format's own rules
// (PKWARE APPNOTE: local headers, central directory, end record), and its
// CRC-32 on the catalogue's check value: "123456789" is 0xCBF43926.
import { inflateRawSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { crc32, zip } from '@/lib/exports/zip'

function read(buf: Buffer) {
  const end = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
  const count = buf.readUInt16LE(end + 10)
  let at = buf.readUInt32LE(end + 16)
  const out: Array<{ name: string; text: string; crcOk: boolean }> = []
  for (let i = 0; i < count; i++) {
    expect(buf.readUInt32LE(at)).toBe(0x02014b50)
    const size = buf.readUInt32LE(at + 20)
    const nameLen = buf.readUInt16LE(at + 28)
    const local = buf.readUInt32LE(at + 42)
    const name = buf.subarray(at + 46, at + 46 + nameLen).toString('utf8')
    const crc = buf.readUInt32LE(at + 16)
    const dataAt = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28)
    const raw = inflateRawSync(buf.subarray(dataAt, dataAt + size))
    out.push({ name, text: raw.toString('utf8'), crcOk: crc32(raw) === crc })
    at += 46 + nameLen
  }
  return out
}

describe('zip', () => {
  it('CRC-32 of "123456789" is the catalogue check value 0xCBF43926', () => {
    expect(crc32(Buffer.from('123456789'))).toBe(0xcbf43926)
  })

  it('reads back every file, its name (UTF-8) and its bytes', () => {
    const files = [
      { name: 'README.txt', text: 'Year-end export\r\n' },
      { name: 'GL_Detail_20250101_20251231.txt', text: 'Journal_ID|Amount\r\n1|36.00\r\n'.repeat(50) },
      { name: 'Café.csv', text: 'a,b\r\n' },
    ]
    const back = read(zip(files.map((f) => ({ name: f.name, data: f.text })), new Date('2026-10-23T12:00:00Z')))
    expect(back).toEqual(files.map((f) => ({ name: f.name, text: f.text, crcOk: true })))
  })
})
