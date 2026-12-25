// Writes the exam's lists and their sha256. By default the engine's own, with no model and nothing sent:
//   EXAM_PLANTS=<plants.json> EXAM_OUT=<folder> npx vitest run -c vitest.expert-exam.config.ts
// A trial with the expert costs money and is run only once Shreya has said yes to an amount, given here in tokens:
//   EXAM_ASK=5 EXAM_MOST_IN=<tokens> EXAM_MOST_OUT=<tokens> (and the key) added to the line above.
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { expect, it } from 'vitest'
import { callModel } from '@/lib/agent/call'
import { engineList, ExamFile, examPayload, expertLists } from './plants'
import { expertRequest } from '@/lib/agent/expert/ask'

const { EXAM_PLANTS, EXAM_OUT, EXAM_ASK, EXAM_MOST_IN, EXAM_MOST_OUT } = process.env

it('writes the lists', async () => {
  if (!EXAM_PLANTS || !EXAM_OUT) throw new Error('say EXAM_PLANTS and EXAM_OUT')
  const file = ExamFile.parse(JSON.parse(readFileSync(EXAM_PLANTS, 'utf8')))
  const out = path.join(EXAM_OUT, EXAM_ASK ? 'expert-lists.json' : 'engine-lists.json')
  if (existsSync(out)) throw new Error(`${out} is there already: the exam is run once`)
  mkdirSync(EXAM_OUT, { recursive: true })
  let lists: unknown
  if (EXAM_ASK) {
    const most = { tokensIn: Number(EXAM_MOST_IN), tokensOut: Number(EXAM_MOST_OUT) }
    if (!(most.tokensIn > 0 && most.tokensOut > 0)) throw new Error('say the most tokens in and out that were approved (EXAM_MOST_IN, EXAM_MOST_OUT)')
    const plants = file.drawn.slice(0, Number(EXAM_ASK))
    // The most one plant can take: two calls, each with the request and the longest answer the call allows.
    const r = expertRequest(examPayload(plants[0])), chars = JSON.stringify(r).length
    const got = await expertLists(plants, (q) => callModel(q), most, { tokensIn: 2 * chars, tokensOut: 2 * r.max_tokens })
    lists = { by: `the expert (${r.model})`, drawn: got.lists, fy2026: [], spent: got.spent, stopped: got.stopped, refused: got.refused }
  } else lists = { by: 'the engine, no model', drawn: file.drawn.map(engineList), fy2026: file.fy2026.map(engineList) }
  const text = JSON.stringify(lists)
  writeFileSync(out, text)
  writeFileSync(`${out}.sha256`, `${createHash('sha256').update(text).digest('hex')}\n`)
  expect(text.length).toBeGreaterThan(2)
})
