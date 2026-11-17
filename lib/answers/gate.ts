/**
 * 04's gates 1 to 5 and the must-nevers for one reading (stages C1 and C2): what keeps a file red, empty when it
 * passes. Shared by the answer-set gates.
 */
import type { Expected, Reading, Score } from './types'

/** What keeps a file's gate red: empty when the reading passes 04's gates 1 to 5 and the must-nevers. */
export function gateProblems(e: Expected, s: Score, r: Reading): string[] {
  const out: string[] = []
  if (!s.kindRight) out.push(`kind ${r.kind} (want ${e.kind})`)
  if (e.lines != null && s.linesRead !== e.lines) out.push(`lines ${s.linesRead}/${e.lines}`)
  if (s.totalsWrong.length) out.push(`totals ${s.totalsWrong.map((k) => `${k}=${r.totals[k]} want ${e.totals[k]}`).join(', ')}`)
  if (s.valuesWrong.length) out.push(`values ${s.valuesWrong.map((k) => `${k}=${r.values[k]} want ${e.values[k]}`).join(', ')}`)
  if (s.rolesWrong.length) out.push(`roles ${s.rolesWrong.map((h) => `${h}=${r.roles[h] ?? '-'} want ${e.roles?.[h]}`).join(', ')}`)
  for (const [code, n] of Object.entries(s.questionsMissed)) out.push(`${code}: ${n} not covered`)
  if (s.asked > 3) out.push(`${s.asked} questions asked (at most 3)`)
  if (s.flagsMissed.length) out.push(`flags missed ${s.flagsMissed.join(', ')}`)
  if (s.falseFlags.length) out.push(`false flags ${s.falseFlags.join(', ')}`)
  if (s.mustNever.length) out.push(`must-never ${s.mustNever.join(', ')}`)
  return out
}
