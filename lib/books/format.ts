// How the books' screens show money (V2 Phase 2h). The routes answer exact
// decimal text ("1234.57"); it is shown as it is, grouped for reading and
// with its currency, never through a float.

/** "1234.57", "USD" -> "$1,234.57"; "-58.20", "EUR" -> "−EUR 58.20". Null or blank -> "–". */
export function booksMoney(text: string | null | undefined, currency = 'USD'): string {
  if (text === null || text === undefined || text.trim() === '') return '–'
  const t = text.trim()
  const negative = t.startsWith('-')
  const [int, dec = ''] = (negative ? t.slice(1) : t).split('.')
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  const cents = (dec + '00').slice(0, 2)
  const symbol = currency === 'USD' ? '$' : `${currency} `
  return `${negative ? '−' : ''}${symbol}${grouped}.${cents}`
}

const ZERO = BigInt(0)

/**
 * Quantities, rates and kilograms (V2 Phase 8 screens): exact decimal text
 * rounded half away from zero to `places`, grouped. "27.05029327", 4 ->
 * "27.0503"; "466871.000000", 0 -> "466,871"; "-0.4", 0 -> "0". Numbers are
 * taken as their decimal text. Null, blank or not a number -> "–".
 */
export function booksNumber(text: string | number | null | undefined, places = 2): string {
  if (text === null || text === undefined) return '–'
  const t = String(text).trim()
  const m = /^(-?)(\d*)(?:\.(\d*))?$/.exec(t)
  if (!m || (m[2] === '' && !m[3])) return '–'
  const dec = (m[3] ?? '').padEnd(places + 1, '0')
  let digits = BigInt(`${m[2] || '0'}${dec.slice(0, places)}`)
  if (Number(dec[places]) >= 5) digits += BigInt(1)
  const s = digits.toString().padStart(places + 1, '0')
  const int = s.slice(0, s.length - places).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  const frac = places > 0 ? `.${s.slice(s.length - places)}` : ''
  return `${m[1] && digits !== ZERO ? '−' : ''}${int}${frac}`
}

/** A price per unit, which carries more than cents: "27.05029327", "USD" -> "$27.0503". */
export function booksRate(text: string | null | undefined, currency = 'USD', places = 4): string {
  const n = booksNumber(text, places)
  if (n === '–') return n
  const negative = n.startsWith('−')
  return `${negative ? '−' : ''}${currency === 'USD' ? '$' : `${currency} `}${negative ? n.slice(1) : n}`
}

/** A fraction as a percentage: "0.382364" -> "38%"; "0.0506", 1 -> "5.1%". */
export function booksShare(text: string | number | null | undefined, places = 0): string {
  if (text === null || text === undefined || String(text).trim() === '') return '–'
  const m = /^(-?)(\d*)(?:\.(\d*))?$/.exec(String(text).trim())
  if (!m) return '–'
  const dec = (m[3] ?? '').padEnd(2, '0')
  const shown = booksNumber(`${m[1]}${m[2] || '0'}${dec.slice(0, 2)}.${dec.slice(2) || '0'}`, places)
  return shown === '–' ? shown : `${shown}%`
}

/** Kilograms as tonnes: "204224.484" -> "204.2"; the decimal point moves, no float. */
export function booksTonnes(kgText: string | null | undefined, places = 1): string {
  if (kgText === null || kgText === undefined) return '–'
  const m = /^(-?)(\d*)(?:\.(\d*))?$/.exec(kgText.trim())
  if (!m) return '–'
  const int = (m[2] || '0').padStart(4, '0')
  return booksNumber(`${m[1]}${int.slice(0, -3)}.${int.slice(-3)}${m[3] ?? ''}`, places)
}

/**
 * A year's tonnes for a tile, or null when no line was counted: a year with nothing counted is not a year of zero.
 * A zero that lines add up to stays a zero.
 */
export function tonnesCounted(kgText: string | null | undefined, lines: number): string | null {
  return lines === 0 && (!kgText || isZeroText(kgText)) ? null : booksTonnes(kgText)
}

/** The exact sum of decimal texts at `places` ("25.00" x 12 -> "300.00"). Blank and null count as zero. */
export function sumText(texts: Array<string | null | undefined>, places = 2): string {
  let total = ZERO
  for (const t of texts) {
    const m = /^(-?)(\d*)(?:\.(\d*))?$/.exec((t ?? '').trim())
    if (!m || (m[2] === '' && !m[3])) continue
    const v = BigInt(`${m[2] || '0'}${(m[3] ?? '').padEnd(places, '0').slice(0, places)}`)
    total += m[1] ? -v : v
  }
  const neg = total < ZERO
  const s = (neg ? -total : total).toString().padStart(places + 1, '0')
  return `${neg ? '-' : ''}${s.slice(0, s.length - places)}${places ? `.${s.slice(s.length - places)}` : ''}`
}

/** True for "0", "0.00", "-0.00". */
export function isZeroText(text: string | null | undefined): boolean {
  return !!text && /^-?0+(\.0+)?$/.test(text.trim())
}

/** A 2024-11-09 date as "9 Nov 2024". */
export function booksDate(iso: string | null | undefined): string {
  if (!iso) return '–'
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso)
  if (!m) return iso
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
  return `${Number(m[3])} ${months[Number(m[2]) - 1]} ${m[1]}`
}
