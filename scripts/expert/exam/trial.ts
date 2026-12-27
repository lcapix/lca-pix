// Asks the expert about the first plants drawn. It costs money: run it only with an amount Shreya has said yes to, given in
// dollars. It needs no checkout where the key is, so it can be made into one file here and run there:
//   node node_modules/.pnpm/rolldown@*/node_modules/rolldown/bin/cli.mjs scripts/expert/exam/trial.ts --platform node --format cjs --tsconfig tsconfig.json --no-code-splitting --file <trial.cjs>
//   node --env-file=<file with ANTHROPIC_API_KEY> <trial.cjs> <plants.json> <out.json> <plants> <most dollars> [plants at once]
// The request is the app's own, less the second model the API may fall back to when the first declines: that one can cost
// more, and the trial is of one model. A call is sent again by itself only when the API turned it away before starting on it
// (rate limit, overloaded). What is known is written as each plant starts and ends, so a trial that was cut short goes on from
// its own file with the same command; one that has a list for every plant is not run again.
import Anthropic from '@anthropic-ai/sdk'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { callModel, costUsd } from '@/lib/agent/call'
import { expertRequest, type Ask } from '@/lib/agent/expert/ask'
import { ExamFile, examPayload, expertLists, type Asked } from './plants'

const [plantsFile, out, n, dollars, atOnce = '1'] = process.argv.slice(2)
async function main() {
  const most = Number(dollars)
  if (!plantsFile || !out || !(Number(n) > 0) || !(most > 0)) throw new Error('say the plants file, the file to write, how many plants, and the most dollars that were approved')
  if (!process.env.ANTHROPIC_API_KEY) throw new Error('no key: nothing was sent')
  const plants = ExamFile.parse(JSON.parse(readFileSync(plantsFile, 'utf8'))).drawn.slice(0, Number(n))
  const client = new Anthropic({ baseURL: process.env.EXAM_BASE_URL ?? 'https://api.anthropic.com', maxRetries: 0 })
  const once: Ask = (q) => callModel({ ...q, betas: undefined, fallbacks: undefined } as unknown as typeof q, client)
  const ask: Ask = async (q) => {
    for (let i = 1; ; i++) {
      try { return await once(q) } catch (e: any) {
        if (i === 6 || !/rate limit|\(529\)/.test(e.message)) throw e
        console.log(`turned away, asking again in ${i * 15} seconds: ${e.message}`)
        await new Promise((go) => setTimeout(go, i * 15_000))
      }
    }
  }
  // The most one plant can take: two calls, each with the request (a token is at least one letter), the reasons a reply was
  // refused, and the longest reply the call allows.
  const r = expertRequest(examPayload(plants[0])), chars = Math.max(...plants.map((p) => JSON.stringify(expertRequest(examPayload(p))).length))
  const by = `the expert (${r.model})`, wording = createHash('sha256').update(JSON.stringify([r.system, r.output_config])).digest('hex')
  let before: Asked | undefined
  if (existsSync(out)) {
    const b = JSON.parse(readFileSync(out, 'utf8'))
    if (b.by !== by || b.wording !== wording) throw new Error(`${out} was asked of another model or in other words: it is not gone on with`)
    if (plants.every((p) => b.drawn.some((l: { id: string }) => l.id === p.ID))) throw new Error(`${out} has a list for every plant: a trial is run once`)
    before = { ...b, lists: b.drawn }
  }
  // A command left in the background is ended by force after 30 minutes on some machines, and a plant cut off by force counts
  // as the most it could take. So no plant is started after 20 minutes, or once the machine asks the trial to end.
  let end = false; const from = Date.now()
  for (const s of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) process.on(s, () => { end = true })
  let said = before?.calls.length ?? 0
  const usd = (a: Asked) => costUsd(a.spent.tokensIn, a.spent.tokensOut)
  const write = (a: Asked) => {
    const json = JSON.stringify({ by, wording, drawn: plants.flatMap((p) => a.lists.filter((l) => l.id === p.ID)), fy2026: [], spent: { ...a.spent, usd: usd(a) }, stopped: a.stopped, refused: a.refused, asking: a.asking, calls: a.calls })
    writeFileSync(out, json); writeFileSync(`${out}.sha256`, `${createHash('sha256').update(json).digest('hex')}\n`)
    for (const c of a.calls.slice(said)) console.log(`${a.lists.length} of ${plants.length}: ${c.tokensIn} tokens in, ${c.tokensOut} out${c.said ? `; ${c.said.slice(0, 200)}` : ''}; $${usd(a).toFixed(3)} so far`)
    said = a.calls.length
  }
  console.log(`${plants.length} plants, ${r.model}, at most $${most.toFixed(2)}${before ? `, going on after ${before.lists.length}` : ''}`)
  const got = await expertLists(plants, ask, most, { tokensIn: 2 * chars + 10_000, tokensOut: 2 * r.max_tokens }, write, { atOnce: Number(atOnce), before, rest: () => end || Date.now() - from > 20 * 60_000 })
  write(got)
  console.log(got.stopped ?? 'all asked')
}
main().catch((e) => { console.error(e.message); process.exit(1) })
