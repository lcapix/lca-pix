/**
 * The QR code drawn for the authenticator app (doc 15 R6.11). Its decoding was checked with OpenCV on 63 codes
 * (versions 1 to 10, every mask); these tests hold the parts the standard fixes, so a change that breaks them shows here.
 */
import { describe, expect, it } from 'vitest'
import { encodeQr, formatBits, penalty, qrPath, QrTooLong, versionBits, versionFor } from '@/lib/auth/qr'

describe('QR code (ISO/IEC 18004, byte mode, level M)', () => {
  it('the format and version bits are the standard table values', () => {
    expect(formatBits(0)).toBe(0x5412)
    expect(versionBits(7)).toBe(0x07c94)
    expect(versionBits(8)).toBe(0x085bc)
    expect(versionBits(9)).toBe(0x09a99)
    expect(versionBits(10)).toBe(0x0a4d3)
  })

  it('picks the smallest version that holds the text, to version 10 (213 bytes)', () => {
    expect(versionFor(14)).toBe(1)
    expect(versionFor(15)).toBe(2)
    expect(versionFor(106)).toBe(6)
    expect(versionFor(107)).toBe(7)
    expect(versionFor(213)).toBe(10)
    expect(() => versionFor(214)).toThrow(QrTooLong)
  })

  it('draws the three finders, the timing lines and the always-dark module', () => {
    const q = encodeQr('otpauth://totp/LCAPIX:owner%40plant.example?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&issuer=LCAPIX')
    expect(q.size).toBe(q.version * 4 + 17)
    const finder = (x0: number, y0: number) => {
      for (let y = 0; y < 7; y++) for (let x = 0; x < 7; x++) {
        const ring = Math.max(Math.abs(x - 3), Math.abs(y - 3))
        expect(q.modules[y0 + y][x0 + x]).toBe(ring !== 2)
      }
    }
    finder(0, 0)
    finder(q.size - 7, 0)
    finder(0, q.size - 7)
    for (let i = 8; i < q.size - 8; i++) {
      expect(q.modules[6][i]).toBe(i % 2 === 0)
      expect(q.modules[i][6]).toBe(i % 2 === 0)
    }
    expect(q.modules[q.size - 8][8]).toBe(true)
  })

  it('the chosen mask has the lowest penalty of the eight', () => {
    const text = 'otpauth://totp/LCAPIX:a%40b.co?secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP&issuer=LCAPIX'
    const chosen = encodeQr(text)
    const scores = [0, 1, 2, 3, 4, 5, 6, 7].map((mask) => penalty(encodeQr(text, { mask }).modules))
    expect(penalty(chosen.modules)).toBe(Math.min(...scores))
  })

  it('the same text always draws the same code; the SVG path has one square per dark module', () => {
    const a = encodeQr('HELLO WORLD')
    expect(encodeQr('HELLO WORLD').modules).toEqual(a.modules)
    const dark = a.modules.flat().filter(Boolean).length
    expect(qrPath(a).match(/M/g)).toHaveLength(dark)
  })
})
