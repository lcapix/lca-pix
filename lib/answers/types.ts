/**
 * Answer sets (redesign stage A, 2026-11-13). A real file, its reading worked
 * out by hand before any reader code, and one shape every reader's output is
 * put in so readers can be scored side by side against the same expectations.
 * See tests/answers/README.md.
 */

/** What a reader made of one file. Every reader, old or new, is put in this shape. */
export interface Reading {
  reader: string
  /** read: something was read; nothing: the file was taken but nothing came of it; refused: turned away; error: failed. */
  outcome: 'read' | 'nothing' | 'refused' | 'error'
  message: string | null
  /** The file's kind as the reader proposed it (or as a person had to pick it), in the answer-set vocabulary. */
  kind: string | null
  /**
   * Distinct source rows whose quantity, amount or time was read. A row that
   * became a line holding only its name (no quantity, no price) is not read;
   * a step made for the whole file is not a row.
   */
  linesRead: number
  /** Process steps made from rows of the file (a routing's operations). */
  operations: number
  /** Lines or values with no cell, line or page behind them. */
  unsourced: number
  totals: Record<string, number>
  values: Record<string, string | number>
  /** What the questions cover, by code (pack, per_order, allocate, density, ...): how many rows or values each code covers. */
  questions: Record<string, number>
  /** How many questions were put to the person (one question can cover many rows). */
  asked: number
  /** Pages the reading took a value, total or line from, by its own refs (documents; C2.10). */
  takenFrom?: number[]
  /**
   * false when the reading is held for the person's confirmation (C2.11, a new layout): its values, lines and totals
   * are proposals, nothing is stated. "Read correctly" is then how much the person has to correct.
   */
  stated?: boolean
  /** Each column's role as the reader proposed it (header, trimmed, to role). */
  roles: Record<string, string>
  /** Problems the reader raised: totals_do_not_tie, module_totals_do_not_tie, ocr, composition_over_100, ... */
  flags: string[]
}

/** The hand-worked reading of one answer-set file. */
export interface Expected {
  id: string
  file: { root: 'repo' | 'corpus'; path: string; sha256: string }
  /** Held-out files are never read while building; they run once, at the end of stage C2. */
  heldOut: boolean
  /** Which held-out batch (1: written 2026-11-16 before gate 6; 2: collected after the gate 6 fixes). */
  heldOutBatch?: number
  /** How many places in the document do not tie (module totals, GWP split), each to be flagged. */
  untiedCount?: number
  /** Held-out batch 3 on: whether the file's layout family is one the first demo supports (C2.6), set before the run. */
  supported?: boolean
  /**
   * Other figures the document prints for a result (by value key before ":", e.g. gwp_total_a1a3_kg), beyond those in
   * values: tables a reader may offer in a which_formula question. The C2 exit gate checks every offered figure is one
   * of the document's own.
   */
  otherFigures?: Record<string, number[]>
  /**
   * A second CAS number printed for one ingredient (C2.9): its key, and the key the ingredient's weight is kept under.
   * Used to score a proposal for it; the gate's values are unchanged.
   */
  sameIngredient?: Record<string, string>
  /** A sibling for the known-layout pairs (C2.12): the seen file whose layout this one shares. Read only by the pair run. */
  pairOf?: string
  /**
   * Pages with no text layer (images), as numbered in the file (C2.10). When set, the 'ocr' flag is due only if the
   * reading took a value, total or line from one of them, and 'flags' leaves 'ocr' out.
   */
  ocrPages?: number[]
  /** For a table in a new layout: the person's answer to confirm_columns, worked by hand before the run. */
  confirmColumns?: { kind: string; roles: Record<string, string> }
  /** Which of V2's two intakes a person would use for it. */
  intake: 'product' | 'books'
  /** The kind a person would pick on V2's import screen (null: V2 has none for it). */
  v2Connector: 'bom' | 'routing' | 'itac' | 'equipment' | 'sds' | 'epd' | null
  plantId?: string
  kind: string
  lines: number | null
  /** The role of each column the model uses, by header (trimmed). */
  roles?: Record<string, string>
  totals: Record<string, number>
  values: Record<string, string | number>
  questions: Record<string, number>
  flags: string[]
  /** Flags a reader must not raise on this file (a check that would be a false alarm). */
  notFlags: string[]
  /** Values only reachable once a person has answered the questions (scored from stage C1). */
  afterAnswers?: Record<string, number>
  /** How each expected number was worked out, and from what. */
  worked: string[]
}

/** One reader's reading of one file, scored against its expected reading. */
export interface Score {
  id: string
  reader: string
  outcome: Reading['outcome']
  kindRight: boolean
  linesRead: number
  linesExpected: number | null
  /** Share of expected lines read, 0..1 (null when the file has no lines). */
  recall: number | null
  /** Lines read beyond the expected count. */
  invented: number
  /** Process steps made that the file does not hold (any, when the file is not a routing). */
  inventedOperations: number
  totalsRight: string[]
  totalsWrong: string[]
  valuesRight: string[]
  valuesWrong: string[]
  rolesRight: string[]
  rolesWrong: string[]
  /** Expected questions not asked, by code (rows not covered). */
  questionsMissed: Record<string, number>
  /** Questions put to the person. */
  asked: number
  flagsMissed: string[]
  falseFlags: string[]
  /** Must-never failures (04-intake.md section 5) this reading commits. */
  mustNever: string[]
}
