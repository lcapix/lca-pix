/**
 * Real files read by the real local intake, as Records keeps them: the Odoo demo company's exports saved as the tabs
 * of one workbook (corpus/erp-odoo, SOURCES.md). Each tab is its own file; the recipes tab's two questions are answered
 * with the intake's own proposed answers, as a person who accepts them would.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { answer, intake, MemoryAnswers, type IntakeContext } from '@/lib/intake'
import { workbookTabs } from '@/lib/intake/table'
import type { WsFile } from '@/lib/workspace/types'

export const ODOO_BOOK = 'odoo-demo-exports-as-tabs.xlsx'
export const corpus = (...p: string[]) => path.resolve(__dirname, '../../../../corpus', ...p)

export async function odooFiles(opts: { answerQuestions?: boolean } = {}): Promise<WsFile[]> {
  const buf = readFileSync(corpus('erp-odoo', ODOO_BOOK))
  const ctx: IntakeContext = { company: 'test', memory: new MemoryAnswers(), kept: new Set() }
  const out: WsFile[] = []
  for (const [i, t] of workbookTabs(buf, ODOO_BOOK)!.entries()) {
    const name = `${ODOO_BOOK} › ${t.sheet}.csv`
    let result = await intake(Buffer.from(t.csv), name, ctx)
    if (opts.answerQuestions !== false && result.asked.length) {
      answer(ctx, result, Object.fromEntries(result.asked.map((q) => [q.code, q.proposed])))
      // Read again with the answers remembered, as Records does (a fresh set of kept files: this one is not a second copy).
      result = await intake(Buffer.from(t.csv), name, { ...ctx, kept: new Set() })
    }
    out.push({ id: `d${101 + i}`, name, sha256: String(i), bytes: t.csv.length, addedAt: '2026-12-03T00:00:00.000Z', result, answers: {}, usedBy: [] })
  }
  return out
}
