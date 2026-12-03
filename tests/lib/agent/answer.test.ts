/**
 * Retry once when the agent's answer leaves names out (lib/agent/answer.ts), on the payload built from ITAC TT0355's
 * real annual records: its five energy rows and its product. The first answer below is the shape of the gate's TT0355
 * run 1 (one name placed, five left out); the agent is a stand-in that records what each request carried, so no credit
 * is spent. The answers are hand-written in the API's shape and name only the files' own names.
 */
import { beforeAll, describe, expect, it } from 'vitest'
import { answerNames } from '@/lib/agent/answer'
import { AgentFailed, type AgentAnswer } from '@/lib/agent/call'
import type { AgentOutput } from '@/lib/agent/ground'
import { plantNames } from '@/lib/agent/names'
import { buildPayload, type AgentPayload, type PayloadKey } from '@/lib/agent/payload'
import { itacFiles } from './real-files'

let payload: AgentPayload
let key: PayloadKey
beforeAll(async () => {
  ;({ payload, key } = buildPayload(plantNames(await itacFiles('TT0355'))))
})

type Placed = AgentOutput['placed'][number]
const at = (p: AgentPayload, id: string) => p.names.find((n) => n.id === id)!
/** Each given name placed as the files say: energy into the site, the product made there. */
const placeAll = (p: AgentPayload): Placed[] => p.names.map((n) => ({
  id: n.id, name: n.name, tier: n.kind === 'product' ? 'product' : 'energy', parent: 'SITE', parent_name: 'the site', serves: [], rows: n.rows, why: 'printed on the year\'s record',
}))
const answer = (output: AgentOutput, tokensIn = 1000, tokensOut = 300): AgentAnswer => ({ output, servedBy: 'claude-opus-5-5', tokensIn, tokensOut })

/** A stand-in agent: answers each request in turn and keeps what it was sent. */
function agent(...replies: Array<(sent: AgentPayload) => AgentAnswer>) {
  const sent: AgentPayload[] = []
  const ask = async (p: AgentPayload) => {
    sent.push(structuredClone(p))
    const reply = replies[sent.length - 1]
    if (!reply) throw new Error(`a call it was not meant to make (call ${sent.length})`)
    return reply(p)
  }
  return { ask, sent }
}

describe('asking once more about the names an answer left out', () => {
  it('fills a short first answer with one second call that carries only the left-out names, as first sent', async () => {
    expect(payload.names.map((n) => n.kind)).toEqual(['energy', 'energy', 'energy', 'energy', 'energy', 'product'])
    const product = payload.names.find((n) => n.kind === 'product')!
    // The first answer places the product and leaves the five energy rows out (the gate's TT0355 run 1).
    const { ask, sent } = agent(
      (p) => answer({ placed: placeAll(p).filter((x) => x.id === product.id), questions: [] }, 1943, 320),
      (p) => answer({ placed: placeAll(p), questions: [] }, 1200, 500),
    )
    const out = await answerNames(payload, key, ask)

    // Two calls, the second about the five left out only.
    expect(sent.length).toBe(2)
    const left = payload.names.filter((n) => n.id !== product.id)
    expect(out.resent).toEqual(left.map((n) => n.id))
    expect(sent[1].names).toEqual(left)
    // Nothing the first request did not send: each name as first sent, the files their rows cite with the same labels,
    // and no other field anywhere.
    for (const n of sent[1].names) expect(n).toEqual(at(payload, n.id))
    for (const f of sent[1].files) expect(payload.files).toContainEqual(f)
    expect(sent[1].files.map((f) => f.file)).toEqual([...new Set(left.flatMap((n) => n.rows.map((r) => r.split(' ')[0])))])
    expect(Object.keys(sent[1]).sort()).toEqual(['files', 'names'])
    for (const n of sent[1].names) expect(Object.keys(n).sort()).toEqual(['id', 'kind', 'name', 'rows'])

    // Every name placed, none asked as "not placed", none set aside; both calls' tokens counted.
    expect(out.grounded.placed.map((p) => p.id).sort()).toEqual(payload.names.map((n) => n.id).sort())
    expect(out.grounded.questions).toEqual([])
    expect(out.grounded.leftOut).toEqual([])
    expect(out.grounded.dropped).toEqual([])
    expect([out.tokensIn, out.tokensOut, out.calls.length, out.retryFailed]).toEqual([1943 + 1200, 320 + 500, 2, null])
    // The second answer's placements cite the rows the names are printed at, as the first's do.
    for (const p of out.grounded.placed) expect(p.rows.map((s) => s.printed)).toEqual(p.rows.map(() => p.name.name))
  })

  it('makes no second call when the first answer settles every name', async () => {
    const { ask, sent } = agent((p) => answer({ placed: placeAll(p), questions: [] }))
    const out = await answerNames(payload, key, ask)
    expect([sent.length, out.resent, out.grounded.leftOut]).toEqual([1, [], []])
  })

  it('counts an agent question as an answer, not a name left out', async () => {
    const [first, ...rest] = payload.names
    const { ask, sent } = agent((p) => answer({ placed: placeAll(p).slice(1), questions: [{ id: first.id, name: first.name, question: 'Is this the whole site?', rows: first.rows }] }))
    const out = await answerNames(payload, key, ask)
    expect([sent.length, out.grounded.questions.map((q) => q.question)]).toEqual([1, ['Is this the whole site?']])
    expect(rest.length).toBe(out.grounded.placed.length)
  })

  it('never calls a third time: what the second answer still leaves out is the plain question', async () => {
    const { ask, sent } = agent(
      () => answer({ placed: [], questions: [] }),
      (p) => answer({ placed: placeAll(p).slice(1), questions: [] }),
    )
    const out = await answerNames(payload, key, ask)
    expect(sent.length).toBe(2)
    expect(out.grounded.leftOut).toEqual([payload.names[0].id])
    expect(out.grounded.questions.map((q) => q.question)).toEqual([`Where does ${payload.names[0].name} go on the plant map? It was not placed.`])
  })

  it('checks the second answer by the same rules: a name or a parent it was not given in that request is set aside as invented', async () => {
    const product = payload.names.find((n) => n.kind === 'product')!
    const energy = payload.names.filter((n) => n.kind === 'energy')
    const { ask } = agent(
      (p) => answer({ placed: placeAll(p).filter((x) => x.id !== energy[0].id && x.id !== energy[1].id), questions: [] }),
      (p) => answer({
        placed: [
          // The product was settled by the first answer and not sent again: answering it again is not allowed.
          { ...placeAll(payload).find((x) => x.id === product.id)! },
          // A name it was never given.
          { id: 'N99', name: 'Compressed air', tier: 'energy', parent: 'SITE', parent_name: 'the site', serves: [], rows: energy[0].rows, why: '' },
          // A parent from the first request, not given in the second.
          { ...placeAll(p).find((x) => x.id === energy[0].id)!, tier: 'stage', parent: product.id, parent_name: product.name },
          placeAll(p).find((x) => x.id === energy[1].id)!,
        ],
        questions: [],
      }),
    )
    const out = await answerNames(payload, key, ask)
    expect(out.grounded.dropped.map((d) => [d.name, d.invented])).toEqual([[product.name, true], ['Compressed air', true], [energy[0].name, true]])
    expect(out.grounded.placed.map((p) => p.id)).toContain(energy[1].id)
    expect(out.grounded.leftOut).toEqual([energy[0].id])
  })

  it('keeps the first answer when the second call fails, with the left-out names asked and both calls\' tokens counted', async () => {
    const { ask, sent } = agent(
      (p) => answer({ placed: placeAll(p).slice(2), questions: [] }, 1943, 320),
      () => { throw new AgentFailed('The answer was cut off before it finished', 900, 64000) },
    )
    const out = await answerNames(payload, key, ask)
    expect(sent.length).toBe(2)
    expect([out.retryFailed, out.tokensIn, out.tokensOut]).toEqual(['The answer was cut off before it finished', 1943 + 900, 320 + 64000])
    expect(out.grounded.leftOut).toEqual(payload.names.slice(0, 2).map((n) => n.id))
    expect(out.grounded.placed.length).toBe(payload.names.length - 2)
  })
})
