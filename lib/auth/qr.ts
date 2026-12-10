/**
 * A QR code for the authenticator app's setup address (doc 15 R6.11): the person points their phone at it instead of
 * typing a 32-letter key. No package. Byte mode, error correction level M (15% of the code can be damaged), versions 1
 * to 10 (up to 213 bytes; an otpauth address with a long email is about 120), the mask chosen by the standard's
 * penalty score. Follows ISO/IEC 18004 as Project Nayuki's reference implementation lays it out (MIT); checked by
 * decoding the codes it draws with OpenCV (research note in doc 15 R6.11).
 *
 * Pure: no Node or browser APIs, so the page draws it and tests read it.
 */

/** Level M per version 1 to 10: error-correction codewords per block, and blocks. */
const ECC_PER_BLOCK = [10, 16, 26, 18, 24, 16, 18, 22, 22, 26]
const BLOCKS = [1, 1, 1, 2, 2, 4, 4, 4, 5, 5]
/** Level M's two format bits (L 01, M 00, Q 11, H 10). */
const LEVEL_M = 0
export const MAX_VERSION = 10

export interface QrCode {
  version: number
  size: number
  mask: number
  /** modules[y][x], true for dark. */
  modules: boolean[][]
}

export class QrTooLong extends Error {}

function rawCodewords(ver: number): number {
  let bits = (16 * ver + 128) * ver + 64
  if (ver >= 2) {
    const align = Math.floor(ver / 7) + 2
    bits -= (25 * align - 10) * align - 55
    if (ver >= 7) bits -= 36
  }
  return Math.floor(bits / 8)
}

function dataCodewords(ver: number): number {
  return rawCodewords(ver) - ECC_PER_BLOCK[ver - 1] * BLOCKS[ver - 1]
}

function alignmentPositions(ver: number): number[] {
  if (ver === 1) return []
  const count = Math.floor(ver / 7) + 2
  const step = ver === 32 ? 26 : Math.ceil((ver * 4 + 4) / (count * 2 - 2)) * 2
  const out = [6]
  for (let pos = ver * 4 + 17 - 7; out.length < count; pos -= step) out.splice(1, 0, pos)
  return out
}

// GF(2^8) with the QR polynomial x^8 + x^4 + x^3 + x^2 + 1.
function gfMultiply(x: number, y: number): number {
  let z = 0
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d)
    z ^= ((y >>> i) & 1) * x
  }
  return z & 0xff
}

function rsDivisor(degree: number): number[] {
  const result: number[] = new Array(degree - 1).fill(0)
  result.push(1)
  let root = 1
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < result.length; j++) {
      result[j] = gfMultiply(result[j], root)
      if (j + 1 < result.length) result[j] ^= result[j + 1]
    }
    root = gfMultiply(root, 0x02)
  }
  return result
}

function rsRemainder(data: number[], divisor: number[]): number[] {
  const result: number[] = divisor.map(() => 0)
  for (const b of data) {
    const factor = b ^ (result.shift() as number)
    result.push(0)
    divisor.forEach((coef, i) => (result[i] ^= gfMultiply(coef, factor)))
  }
  return result
}

function utf8(text: string): number[] {
  return Array.from(new TextEncoder().encode(text))
}

/** The smallest version (1 to 10) at level M that holds `bytes` bytes in byte mode. */
export function versionFor(bytes: number): number {
  for (let ver = 1; ver <= MAX_VERSION; ver++) {
    const countBits = ver <= 9 ? 8 : 16
    if (4 + countBits + bytes * 8 <= dataCodewords(ver) * 8) return ver
  }
  throw new QrTooLong(`${bytes} bytes is more than a version ${MAX_VERSION} QR code at level M holds`)
}

function codewords(bytes: number[], ver: number): number[] {
  const capacityBits = dataCodewords(ver) * 8
  const bits: number[] = []
  const put = (value: number, length: number) => {
    for (let i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1)
  }
  put(0b0100, 4)
  put(bytes.length, ver <= 9 ? 8 : 16)
  for (const b of bytes) put(b, 8)
  put(0, Math.min(4, capacityBits - bits.length))
  put(0, (8 - (bits.length % 8)) % 8)
  for (let pad = 0xec; bits.length < capacityBits; pad ^= 0xec ^ 0x11) put(pad, 8)
  const data: number[] = []
  for (let i = 0; i < bits.length; i += 8) data.push(bits.slice(i, i + 8).reduce((a, b) => (a << 1) | b, 0))

  // Split into blocks, add each block's error correction, then interleave.
  const numBlocks = BLOCKS[ver - 1]
  const eccLen = ECC_PER_BLOCK[ver - 1]
  const raw = rawCodewords(ver)
  const numShort = numBlocks - (raw % numBlocks)
  const shortLen = Math.floor(raw / numBlocks)
  const divisor = rsDivisor(eccLen)
  const blocks: number[][] = []
  for (let i = 0, k = 0; i < numBlocks; i++) {
    const dat = data.slice(k, k + shortLen - eccLen + (i < numShort ? 0 : 1))
    k += dat.length
    const ecc = rsRemainder(dat, divisor)
    if (i < numShort) dat.push(0)
    blocks.push(dat.concat(ecc))
  }
  const out: number[] = []
  for (let i = 0; i < blocks[0].length; i++) {
    blocks.forEach((block, j) => {
      if (i !== shortLen - eccLen || j >= numShort) out.push(block[i])
    })
  }
  return out
}

function masked(mask: number, x: number, y: number): boolean {
  switch (mask) {
    case 0: return (x + y) % 2 === 0
    case 1: return y % 2 === 0
    case 2: return x % 3 === 0
    case 3: return (x + y) % 3 === 0
    case 4: return (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0
    case 5: return ((x * y) % 2) + ((x * y) % 3) === 0
    case 6: return (((x * y) % 2) + ((x * y) % 3)) % 2 === 0
    default: return (((x + y) % 2) + ((x * y) % 3)) % 2 === 0
  }
}

/** The 15 format bits for level M and a mask: BCH(15,5), then XOR 0x5412. */
export function formatBits(mask: number): number {
  const data = (LEVEL_M << 3) | mask
  let rem = data
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537)
  return ((data << 10) | rem) ^ 0x5412
}

/** The 18 version bits (versions 7 and up): BCH(18,6). */
export function versionBits(ver: number): number {
  let rem = ver
  for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25)
  return (ver << 12) | rem
}

function draw(ver: number, data: number[], mask: number): boolean[][] {
  const size = ver * 4 + 17
  const modules: boolean[][] = Array.from({ length: size }, () => new Array(size).fill(false))
  const fixed: boolean[][] = Array.from({ length: size }, () => new Array(size).fill(false))
  const set = (x: number, y: number, dark: boolean) => {
    modules[y][x] = dark
    fixed[y][x] = true
  }
  const bit = (v: number, i: number) => ((v >>> i) & 1) !== 0

  for (let i = 0; i < size; i++) {
    set(6, i, i % 2 === 0)
    set(i, 6, i % 2 === 0)
  }
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const x = cx + dx
        const y = cy + dy
        const dist = Math.max(Math.abs(dx), Math.abs(dy))
        if (x >= 0 && x < size && y >= 0 && y < size) set(x, y, dist !== 2 && dist !== 4)
      }
    }
  }
  const align = alignmentPositions(ver)
  const last = align.length - 1
  align.forEach((ax, i) => {
    align.forEach((ay, j) => {
      if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) return
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(ax + dx, ay + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1)
    })
  })
  const fmt = formatBits(mask)
  for (let i = 0; i <= 5; i++) set(8, i, bit(fmt, i))
  set(8, 7, bit(fmt, 6))
  set(8, 8, bit(fmt, 7))
  set(7, 8, bit(fmt, 8))
  for (let i = 9; i < 15; i++) set(14 - i, 8, bit(fmt, i))
  for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(fmt, i))
  for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(fmt, i))
  set(8, size - 8, true)
  if (ver >= 7) {
    const vb = versionBits(ver)
    for (let i = 0; i < 18; i++) {
      const a = size - 11 + (i % 3)
      const b = Math.floor(i / 3)
      set(a, b, bit(vb, i))
      set(b, a, bit(vb, i))
    }
  }

  // The data, in two-column zigzags from the bottom right, skipping the timing column; then the mask.
  let i = 0
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j
        const upward = ((right + 1) & 2) === 0
        const y = upward ? size - 1 - vert : vert
        if (!fixed[y][x] && i < data.length * 8) {
          modules[y][x] = bit(data[i >>> 3], 7 - (i & 7))
          i++
        }
      }
    }
  }
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (!fixed[y][x] && masked(mask, x, y)) modules[y][x] = !modules[y][x]
  return modules
}

/** The standard's penalty (ISO/IEC 18004 §7.8.3): runs, 2x2 blocks, finder look-alikes, dark balance. Lower is better. */
export function penalty(modules: boolean[][]): number {
  const size = modules.length
  let score = 0
  const lines: boolean[][] = []
  for (let y = 0; y < size; y++) lines.push(modules[y])
  for (let x = 0; x < size; x++) lines.push(modules.map((row) => row[x]))
  const finder = [true, false, true, true, true, false, true]
  for (const line of lines) {
    let run = 1
    for (let i = 1; i <= line.length; i++) {
      if (i < line.length && line[i] === line[i - 1]) run++
      else {
        if (run >= 5) score += 3 + (run - 5)
        run = 1
      }
    }
    // A 1:1:3:1:1 dark-light pattern with four light modules (or the edge) on either side.
    for (let i = 0; i + 7 <= line.length; i++) {
      if (!finder.every((v, k) => line[i + k] === v)) continue
      const lightBefore = [1, 2, 3, 4].every((k) => i - k < 0 || !line[i - k])
      const lightAfter = [0, 1, 2, 3].every((k) => i + 7 + k >= line.length || !line[i + 7 + k])
      if (lightBefore || lightAfter) score += 40
    }
  }
  for (let y = 0; y + 1 < size; y++) {
    for (let x = 0; x + 1 < size; x++) {
      const c = modules[y][x]
      if (c === modules[y][x + 1] && c === modules[y + 1][x] && c === modules[y + 1][x + 1]) score += 3
    }
  }
  const dark = modules.reduce((n, row) => n + row.filter(Boolean).length, 0)
  const total = size * size
  score += Math.floor(Math.abs(dark * 20 - total * 10) / total) * 10
  return score
}

/** The QR code for `text` (UTF-8, byte mode, level M), with the lowest-penalty mask unless one is named. */
export function encodeQr(text: string, opts: { mask?: number } = {}): QrCode {
  const bytes = utf8(text)
  const version = versionFor(bytes.length)
  const data = codewords(bytes, version)
  const masks = opts.mask == null ? [0, 1, 2, 3, 4, 5, 6, 7] : [opts.mask]
  let best: QrCode | null = null
  let bestScore = Infinity
  for (const mask of masks) {
    const modules = draw(version, data, mask)
    const score = masks.length === 1 ? 0 : penalty(modules)
    if (score < bestScore) {
      best = { version, size: modules.length, mask, modules }
      bestScore = score
    }
  }
  return best as QrCode
}

/** An SVG path of the dark modules, one unit each, offset by a quiet zone of four. */
export function qrPath(code: QrCode, quiet = 4): string {
  const parts: string[] = []
  code.modules.forEach((row, y) => row.forEach((dark, x) => dark && parts.push(`M${x + quiet} ${y + quiet}h1v1h-1z`)))
  return parts.join('')
}
