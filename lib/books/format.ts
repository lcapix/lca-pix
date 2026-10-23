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
