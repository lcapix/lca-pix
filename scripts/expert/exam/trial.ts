// Asks the expert about the first plants drawn. It costs money: run it only with an amount Shreya has said yes to, given in
// tokens. It needs no checkout where the key is, so it can be made into one file here and run there:
//   node node_modules/.pnpm/rolldown@*/node_modules/rolldown/bin/cli.mjs scripts/expert/exam/trial.ts --platform node --format cjs --tsconfig tsconfig.json --no-code-splitting --file <trial.cjs>
//   node --env-file=<file with ANTHROPIC_API_KEY> <trial.cjs> <plants.json> <out.json> <plants> <most tokens in> <most tokens out>
// The request is the app's own, less the second model the API may fall back to when the first declines: that one can cost
// more, and the trial is of one model. A call is never sent twice by itself. What is known is written after every plant.
import Anthropic from '@anthropic-ai/sdk'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { callModel, costUsd } from '@/lib/agent/call'
import { expertRequest, type Ask } from '@/lib/agent/expert/ask'
import { ExamFile, examPayload, expertLists, type Asked } from './plants'

const [plantsFile, out, n, mostIn, mostOut] = process.argv.slice(2)
async function main() {
  const most = { tokensIn: Number(mostIn), tokensOut: Number(mostOut) }
  if (!plantsFile || !out || !(Number(n) > 0) || !(most.tokensIn > 0) || !(most.tokensOut > 0)) throw new Error('say the plants file, the file to write, how many plants, and the most tokens in and out that were approved')
  if (existsSync(out)) throw new Error(`${out} is there already: a trial is run once`)
  if (!process.env.ANTHROPIC_API_KEY) throw new Error('no key: nothing was sent')
  const plants = ExamFile.parse(JSON.parse(readFileSync(plantsFile, 'utf8'))).drawn.slice(0, Number(n))
  const client = new Anthropic({ baseURL: process.env.EXAM_BASE_URL ?? 'https://api.anthropic.com', maxRetries: 0 })
  const ask: Ask = (q) => callModel({ ...q, betas: undefined, fallbacks: undefined } as unknown as typeof q, client)
  // The most one plant can take: two calls, each with the request (a token is at least one letter), the reasons a reply was
  // refused, and the longest reply the call allows.
  const r = expertRequest(examPayload(plants[0])), chars = Math.max(...plants.map((p) => JSON.stringify(expertRequest(examPayload(p))).length))
  const write = (a: Asked) => {
    const text = JSON.stringify({ by: `the expert (${r.model})`, drawn: a.lists, fy2026: [], spent: { ...a.spent, usd: costUsd(a.spent.tokensIn, a.spent.tokensOut) }, stopped: a.stopped, refused: a.refused, calls: a.calls })
    writeFileSync(out, text); writeFileSync(`${out}.sha256`, `${createHash('sha256').update(text).digest('hex')}\n`)
    const last = a.calls[a.calls.length - 1]
    if (last && !a.stopped) console.log(`plant ${a.calls.length} of ${plants.length}: ${last.tokensIn} tokens in, ${last.tokensOut} out${last.said ? `; ${last.said.slice(0, 200)}` : ''}; $${costUsd(a.spent.tokensIn, a.spent.tokensOut).toFixed(3)} so far`)
  }
  console.log(`${plants.length} plants, ${r.model}, at most $${costUsd(most.tokensIn, most.tokensOut).toFixed(2)}`)
  const got = await expertLists(plants, ask, most, { tokensIn: 2 * chars + 10_000, tokensOut: 2 * r.max_tokens }, write)
  if (got.stopped) write(got)
  console.log(got.stopped ?? 'all asked')
}
main().catch((e) => { console.error(e.message); process.exit(1) })
