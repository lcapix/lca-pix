// Reading figures off a screen and comparing them with the hand work at the screen's own rounding (doc 17 §3): a screen
// showing $99.86 is right when the hand figure rounds to 99.86, whatever more places the hand work carries.
import Decimal from 'decimal.js'

/** Every number in a text, as written: "$1,456,395.62" -> { text, value: '1456395.62', places: 2 }. */
export function numbersIn(text) {
  const out = []
  for (const m of String(text ?? '').matchAll(/(−|-)?\$?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?/g)) {
    const neg = !!m[1]
    const int = m[2].replace(/,/g, '')
    const dec = m[3] ?? ''
    out.push({ text: m[0], value: `${neg ? '-' : ''}${int}${dec ? `.${dec}` : ''}`, places: dec.length, index: m.index })
  }
  return out
}

/** The hand figure rounded the way the screen rounded its own. */
export function atShown(hand, shown) {
  const places = (String(shown).split('.')[1] ?? '').length
  return new Decimal(hand).toDecimalPlaces(places, Decimal.ROUND_HALF_UP).toFixed(places)
}

/** True when the shown figure equals the hand figure at the shown rounding. */
export function sameAtShown(shown, hand) {
  if (shown == null || hand == null) return false
  return new Decimal(String(shown).replace(/,/g, '')).eq(new Decimal(atShown(hand, String(shown).replace(/,/g, ''))))
}

/** The first money figure after a label in a text ("per piece" etc.), or the first money figure at all. */
export function firstMoney(text) {
  const m = String(text ?? '').match(/(−|-)?\$(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?/)
  return m ? `${m[1] ? '-' : ''}${m[2].replace(/,/g, '')}${m[3] ? `.${m[3]}` : ''}` : null
}
/** The first figure followed by "kg". */
export function firstKg(text) {
  const m = String(text ?? '').match(/(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?\s*kg/)
  return m ? `${m[1].replace(/,/g, '')}${m[2] ? `.${m[2]}` : ''}` : null
}

/** a x b = c as shown: true when c equals a x b within half a unit of c's last shown digit plus what the rounding of a
 * and b can move it (each shown figure is the true one to within half its last digit). */
export function productHolds(a, b, c) {
  const [A, B, C] = [a, b, c].map((x) => new Decimal(String(x).replace(/,/g, '')))
  const half = (x) => new Decimal(5).times(new Decimal(10).pow(-((String(x).split('.')[1] ?? '').length + 1)))
  const slack = half(c).plus(half(a).times(B.abs())).plus(half(b).times(A.abs())).plus(half(a).times(half(b)))
  return A.times(B).minus(C).abs().lte(slack)
}
