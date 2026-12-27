// Writes the exam's lists and their sha256. By default the engine's own, with no model and nothing sent:
//   EXAM_PLANTS=<plants.json> EXAM_OUT=<folder> npx vitest run -c vitest.expert-exam.config.ts
// A trial with the expert costs money and is run only once Shreya has said yes to an amount: scripts/expert/exam/trial.ts.
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { expect, it } from 'vitest'
import { engineList, ExamFile } from './plants'

const { EXAM_PLANTS, EXAM_OUT } = process.env

it('writes the lists', async () => {
  if (!EXAM_PLANTS || !EXAM_OUT) throw new Error('say EXAM_PLANTS and EXAM_OUT')
  const file = ExamFile.parse(JSON.parse(readFileSync(EXAM_PLANTS, 'utf8')))
  const out = path.join(EXAM_OUT, 'engine-lists.json')
  if (existsSync(out)) throw new Error(`${out} is there already: the exam is run once`)
  mkdirSync(EXAM_OUT, { recursive: true })
  const lists = { by: 'the engine, no model', drawn: file.drawn.map(engineList), fy2026: file.fy2026.map(engineList) }
  const text = JSON.stringify(lists)
  writeFileSync(out, text)
  writeFileSync(`${out}.sha256`, `${createHash('sha256').update(text).digest('hex')}\n`)
  expect(text.length).toBeGreaterThan(2)
})
