/**
 * Confirm first (C2.11): a file of a new layout is held until the person confirms it. In tests that build a model from
 * a file, the person accepts the reading as proposed: a table's kind and columns (remembered for the layout, then the
 * file is read again), or a document's values (applied to that document).
 */
import { answer, confirmReading, intake, type IntakeContext, type IntakeResult } from '@/lib/intake'

export async function confirmedIntake(buf: Buffer, name: string, ctx: IntakeContext): Promise<IntakeResult> {
  const first = await intake(buf, name, ctx)
  if (first.status !== 'held') return first
  const columns = first.asked.find((q) => q.code === 'confirm_columns')
  if (columns) {
    answer(ctx, first, { confirm_columns: columns.proposed })
    return intake(buf, name, { ...ctx, kept: new Set() })
  }
  return confirmReading(first, 'confirm')
}
