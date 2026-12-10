/**
 * Reader (b): the new intake (lib/intake, fixed rules) put in the answer-set
 * shape, so it is scored beside baseline (a) on the same expectations.
 */
import { intake, type IntakeContext, type IntakeResult } from '@/lib/intake'
import type { Expected, Reading } from './types'

export function toReading(r: IntakeResult, reader = 'intake-b'): Reading {
  const questions: Record<string, number> = {}
  // A question asked once per thing it is about (density:UN1268, one per waste) counts as its kind of question (density).
  for (const q of [...r.asked, ...r.remembered.map((x) => x.question)]) { const c = q.code.split(':')[0]; questions[c] = (questions[c] ?? 0) + q.covers.length }
  // A manifest or order question covers a whole file: count the rows it settles as the lines it names.
  for (const q of [...r.asked, ...r.remembered.map((x) => x.question)]) if (q.code === 'per_order') questions.per_order = 1
  const anything = r.read.lines.length > 0 || Object.keys(r.read.values).length > 0
  return {
    reader,
    outcome: r.duplicate ? 'refused' : anything ? 'read' : 'nothing',
    message: r.message ?? r.kind.reason,
    kind: r.kind.value === 'unknown' ? null : r.kind.value,
    linesRead: r.read.lines.length,
    operations: r.kind.value === 'routing' ? r.read.lines.length : 0,
    // Documents say where every value was read: one without a page, row or column is a number without a source.
    unsourced: r.read.lines.filter((l) => !l.ref).length
      + (r.read.refs ? Object.keys(r.read.values).filter((k) => !r.read.refs![k]).length
        + Object.keys(r.read.totals).filter((k) => !r.read.refs![`total:${k}`]).length : 0),
    totals: r.read.totals,
    values: r.read.values,
    questions,
    // The one confirmation of a new layout is not one of 04's "at most three" (C2.11).
    asked: r.asked.filter((q) => !['confirm_reading', 'confirm_columns'].includes(q.code)).length,
    stated: r.status !== 'held',
    takenFrom: [...new Set([...Object.values(r.read.refs ?? {}), ...r.read.lines.map((l) => l.ref)]
      .flatMap((ref) => [...ref.matchAll(/\bpage (\d+)/g)].map((m) => Number(m[1]))))].sort((a, b) => a - b),
    roles: Object.fromEntries(Object.entries(r.roles).map(([h, p]) => [h, p.value])),
    flags: r.read.flags.filter((f) => f.code !== 'check').map((f) => f.code),
  }
}

export async function readWithIntake(expected: Expected, buf: Buffer, name: string, ctx: IntakeContext): Promise<{ reading: Reading; result: IntakeResult }> {
  const result = await intake(buf, name, { ...ctx, plantId: expected.plantId ?? ctx.plantId })
  return { reading: toReading(result), result }
}
