/**
 * V2 sprint, T8: reads the text of a STEP file (ISO 10303-21) into its numbered records. Written here because the ready-made
 * readers carry a licence that is the owner's to choose (docs/testing/v2-sprint/T8.md).
 *
 * The file is untrusted. It is read one character at a time with no regular expression, nested brackets and record counts
 * have a limit, nothing in it is run, and no path or address in it is followed. A record is only taken apart when something
 * asks for it, so a file of half a million points costs what its faces use.
 */

/** Why a file is not read, in words for the person who dropped it. */
export class ShapeRefusal extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ShapeRefusal'
  }
}

/** #12, .T., $ or *, a number, a text, a list, or a value with its type's name: LENGTH_MEASURE(25.4). */
export type Value = Ref | Enum | number | string | null | Value[] | Typed
export interface Ref { ref: number }
export interface Enum { is: string }
export interface Typed { type: string; args: Value[] }
/** One numbered record: one named part, or several when the file writes a record as a combination. */
export interface Rec { id: number; parts: Typed[] }

export const isRef = (v: Value | undefined): v is Ref => typeof v === 'object' && v !== null && !Array.isArray(v) && 'ref' in v
export const isEnum = (v: Value | undefined): v is Enum => typeof v === 'object' && v !== null && !Array.isArray(v) && 'is' in v
export const isTyped = (v: Value | undefined): v is Typed => typeof v === 'object' && v !== null && !Array.isArray(v) && 'type' in v

/** At most this many numbered records, and this many brackets inside one another. */
export const MOST_RECORDS = 3_000_000
const DEEPEST = 32

const SP = 32, QUOTE = 39, LP = 40, RP = 41, STAR = 42, PLUS = 43, COMMA = 44, MINUS = 45, DOT = 46, SLASH = 47, SEMI = 59, EQ = 61, HASH = 35, DOLLAR = 36, DQUOTE = 34
const digit = (c: number) => c >= 48 && c <= 57
const letter = (c: number) => (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95

export class Part21 {
  /** What the file calls its own schema: CONFIG_CONTROL_DESIGN (AP203), AUTOMOTIVE_DESIGN (AP214), AP242... */
  readonly schema: string
  /** The header's own description of the file, where a simulated file says so. */
  readonly description: string
  private readonly at = new Map<number, number>()
  private readonly read = new Map<number, Rec>()
  /** Each record's first name, for finding every record of a kind; '(' for a combination. */
  private readonly kinds = new Map<string, number[]>()
  private pos = 0

  constructor(private readonly text: string, private readonly check: () => void = () => {}) {
    if (!startsWithMark(text)) throw new ShapeRefusal('This is not a STEP file: it does not start as one does (ISO-10303-21).')
    const head = this.section('HEADER')
    if (head < 0) throw new ShapeRefusal('This STEP file has no header, so it cannot be read.')
    let schema = '', description = ''
    this.pos = head
    for (let n = 0; n < 20; n++) {
      this.space()
      const name = this.word()
      if (!name || name === 'ENDSEC') break
      this.space()
      if (this.text.charCodeAt(this.pos) !== LP) break
      const args = this.list(0)
      this.space()
      if (this.text.charCodeAt(this.pos) === SEMI) this.pos++
      const first = args[0]
      const words = Array.isArray(first) ? first.filter((x): x is string => typeof x === 'string').join(' ') : typeof first === 'string' ? first : ''
      if (name === 'FILE_SCHEMA') schema = words
      if (name === 'FILE_DESCRIPTION') description = words
    }
    this.schema = schema.trim().slice(0, 200)
    this.description = description.trim().slice(0, 300)
    this.index()
    if (!this.at.size) throw new ShapeRefusal('This STEP file holds no shape: it has a header and nothing after it.')
  }

  get size() { return this.at.size }

  /** The start of a section's first record, or -1. */
  private section(name: string, from = 0): number {
    let i = this.text.indexOf(name, from)
    while (i >= 0) {
      let j = i + name.length
      while (this.text.charCodeAt(j) <= SP) j++
      if (this.text.charCodeAt(j) === SEMI) return j + 1
      i = this.text.indexOf(name, i + 1)
    }
    return -1
  }

  /** Where each numbered record starts. A file cut short, or with one number used twice, is refused. */
  private index(): void {
    const t = this.text, n = t.length
    let i = this.section('DATA')
    if (i < 0) throw new ShapeRefusal('This STEP file has no data in it.')
    let ended = false
    while (i < n) {
      i = this.skip(i)
      if (i >= n) break
      const c = t.charCodeAt(i)
      if (c === HASH) {
        let id = 0
        i++
        const from = i
        while (digit(t.charCodeAt(i))) { id = id * 10 + t.charCodeAt(i) - 48; i++ }
        if (i === from || i - from > 15) throw new ShapeRefusal('This STEP file is damaged: a record has no readable number.')
        i = this.skip(i)
        if (t.charCodeAt(i) !== EQ) throw new ShapeRefusal(`This STEP file is damaged at record ${id}.`)
        i = this.skip(i + 1)
        if (this.at.has(id)) throw new ShapeRefusal(`This STEP file is damaged: it uses the number ${id} twice.`)
        this.at.set(id, i)
        if (this.at.size > MOST_RECORDS) throw new ShapeRefusal(`This STEP file has more than ${MOST_RECORDS.toLocaleString('en-US')} records, more than is read here.`)
        if (this.at.size % 20000 === 0) this.check()
        let k = '('
        if (t.charCodeAt(i) !== LP) { const s = i; while (letter(t.charCodeAt(i)) || digit(t.charCodeAt(i))) i++; k = t.slice(s, i).toUpperCase() }
        const l = this.kinds.get(k)
        if (l) l.push(id); else this.kinds.set(k, [id])
        i = this.end(i)
      } else if (letter(c)) {
        const s = i
        while (letter(t.charCodeAt(i)) || digit(t.charCodeAt(i)) || t.charCodeAt(i) === MINUS) i++
        const w = t.slice(s, i).toUpperCase()
        if (w === 'END-ISO-10303-21') { ended = true; break }
        i = this.end(i) // ENDSEC; DATA; and what a later edition may put between them
      } else throw new ShapeRefusal('This STEP file is damaged: there is something in it that is not a record.')
    }
    if (!ended) throw new ShapeRefusal('This STEP file is cut short: its last line is missing. Copy or export it again.')
  }

  /** The next character that is neither space nor comment. */
  private skip(i: number): number {
    const t = this.text
    for (;;) {
      while (i < t.length && t.charCodeAt(i) <= SP) i++
      if (t.charCodeAt(i) === SLASH && t.charCodeAt(i + 1) === STAR) {
        const e = t.indexOf('*/', i + 2)
        if (e < 0) return t.length
        i = e + 2
      } else return i
    }
  }

  /** Just after the semicolon that ends the record at i, minding quoted text and comments. */
  private end(i: number): number {
    const t = this.text, n = t.length
    while (i < n) {
      const c = t.charCodeAt(i)
      if (c === SEMI) return i + 1
      if (c === QUOTE) { const e = t.indexOf("'", i + 1); if (e < 0) return n; i = e + 1 }
      else if (c === SLASH && t.charCodeAt(i + 1) === STAR) i = this.skip(i)
      else i++
    }
    return n
  }

  /** Every record whose first name is this. */
  all(kind: string): Rec[] {
    return (this.kinds.get(kind) ?? []).map((id) => this.get(id))
  }

  /** Every record that has this part, the ones written as a combination included. */
  having(kind: string): Rec[] {
    return [...this.all(kind), ...this.all('(').filter((r) => r.parts.some((p) => p.type === kind))]
  }

  /** The names in the file that end in this. */
  kindsEnding(end: string): string[] { return [...this.kinds.keys()].filter((k) => k.endsWith(end)) }

  has(id: number): boolean { return this.at.has(id) }

  /** A record, taken apart. Points and the like are asked for with keep false: a file may hold half a million of them. */
  get(id: number, keep = true): Rec {
    const known = this.read.get(id)
    if (known) return known
    const start = this.at.get(id)
    if (start === undefined) throw new ShapeRefusal(`This STEP file is damaged: it points to record ${id}, which is not in it.`)
    this.pos = start
    const parts: Typed[] = []
    if (this.text.charCodeAt(this.pos) === LP) {
      this.pos++
      for (;;) {
        this.space()
        if (this.text.charCodeAt(this.pos) === RP || this.pos >= this.text.length) break
        const name = this.word()
        if (!name) throw new ShapeRefusal(`This STEP file is damaged at record ${id}.`)
        this.space()
        parts.push({ type: name, args: this.list(0) })
        if (parts.length > 64) throw new ShapeRefusal(`This STEP file is damaged at record ${id}.`)
      }
    } else {
      const name = this.word()
      this.space()
      if (!name || this.text.charCodeAt(this.pos) !== LP) throw new ShapeRefusal(`This STEP file is damaged at record ${id}.`)
      parts.push({ type: name, args: this.list(0) })
    }
    const rec = { id, parts }
    if (keep) this.read.set(id, rec)
    return rec
  }

  private space(): void { this.pos = this.skip(this.pos) }

  private word(): string {
    const s = this.pos
    while (letter(this.text.charCodeAt(this.pos)) || (this.pos > s && digit(this.text.charCodeAt(this.pos)))) this.pos++
    return this.text.slice(s, this.pos).toUpperCase()
  }

  private list(depth: number): Value[] {
    if (depth > DEEPEST) throw new ShapeRefusal('This STEP file is damaged: its brackets go deeper than any real file\'s.')
    const out: Value[] = []
    this.pos++ // the opening bracket
    for (;;) {
      this.space()
      const c = this.text.charCodeAt(this.pos)
      if (c === RP) { this.pos++; return out }
      if (c === COMMA) { this.pos++; continue }
      if (this.pos >= this.text.length || c === SEMI) throw new ShapeRefusal('This STEP file is damaged: a bracket is never closed.')
      out.push(this.value(depth))
    }
  }

  private value(depth: number): Value {
    const t = this.text, c = t.charCodeAt(this.pos)
    if (c === HASH) {
      let id = 0
      this.pos++
      while (digit(t.charCodeAt(this.pos))) { id = id * 10 + t.charCodeAt(this.pos) - 48; this.pos++ }
      return { ref: id }
    }
    if (c === LP) return this.list(depth + 1)
    if (c === DOLLAR || c === STAR) { this.pos++; return null }
    if (c === QUOTE) return this.quoted()
    if (c === DQUOTE) { const e = t.indexOf('"', this.pos + 1); const s = t.slice(this.pos + 1, e < 0 ? t.length : e); this.pos = e < 0 ? t.length : e + 1; return s }
    if (c === DOT && letter(t.charCodeAt(this.pos + 1))) {
      this.pos++
      const s = this.pos
      while (letter(t.charCodeAt(this.pos)) || digit(t.charCodeAt(this.pos))) this.pos++
      const is = t.slice(s, this.pos).toUpperCase()
      if (t.charCodeAt(this.pos) === DOT) this.pos++
      return { is }
    }
    if (digit(c) || c === MINUS || c === PLUS || c === DOT) {
      const s = this.pos++
      for (;;) {
        const d = t.charCodeAt(this.pos)
        const e = t.charCodeAt(this.pos - 1)
        if (digit(d) || d === DOT || d === 69 || d === 101 || ((d === MINUS || d === PLUS) && (e === 69 || e === 101))) this.pos++
        else break
      }
      const v = Number(t.slice(s, this.pos))
      if (!Number.isFinite(v)) throw new ShapeRefusal('This STEP file is damaged: a number in it cannot be read.')
      return v
    }
    if (letter(c)) {
      const type = this.word()
      this.space()
      if (t.charCodeAt(this.pos) === LP) return { type, args: this.list(depth + 1) }
      return { is: type }
    }
    throw new ShapeRefusal('This STEP file is damaged: there is something in it that cannot be read.')
  }

  /** A quoted text: '' is one quote, and \X2\ writes letters by their code. */
  private quoted(): string {
    const t = this.text
    let s = ''
    this.pos++
    for (;;) {
      const e = t.indexOf("'", this.pos)
      if (e < 0) { this.pos = t.length; return plain(s) }
      s += t.slice(this.pos, e)
      this.pos = e + 1
      if (t.charCodeAt(this.pos) !== QUOTE) return plain(s)
      s += "'"
      this.pos++
    }
  }
}

function startsWithMark(text: string): boolean {
  let i = 0
  if (text.charCodeAt(0) === 0xfeff) i = 1
  if (text.startsWith('\u00ef\u00bb\u00bf')) i = 3 // a byte mark, read as three letters
  while (i < 200 && text.charCodeAt(i) <= SP) i++
  return text.startsWith('ISO-10303-21', i)
}

/** Whether a file's first bytes are a STEP file's, whatever its name ends in. */
export function isStep(buf: Buffer): boolean {
  return startsWithMark(buf.subarray(0, 240).toString('latin1'))
}

/** \X2\00E9\X0\ as é; other codes are left out. Control characters never pass. */
function plain(s: string): string {
  let out = ''
  for (let i = 0; i < s.length;) {
    if (s.startsWith('\\X2\\', i)) {
      const e = s.indexOf('\\X0\\', i + 4)
      const hex = s.slice(i + 4, e < 0 ? s.length : e)
      for (let j = 0; j + 4 <= hex.length; j += 4) { const c = parseInt(hex.slice(j, j + 4), 16); if (c >= SP) out += String.fromCharCode(c) }
      i = e < 0 ? s.length : e + 4
    } else if (s.startsWith('\\X\\', i)) {
      const c = parseInt(s.slice(i + 3, i + 5), 16)
      if (c >= SP) out += String.fromCharCode(c)
      i += 5
    } else {
      if (s.charCodeAt(i) >= SP) out += s[i]
      i++
    }
  }
  return out
}
