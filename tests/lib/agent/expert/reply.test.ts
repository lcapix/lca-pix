// What may be sent, and what may come back (V2 sprint T7). No model is called here: every reply is a recorded one.
import { describe, expect, it } from 'vitest'
import { askExpert, expertRequest, type Reply } from '@/lib/agent/expert/ask'
import { possibleChanges } from '@/lib/agent/expert/changes'
import type { PlantFacts } from '@/lib/agent/expert/facts'
import { ground } from '@/lib/agent/expert/ground'
import { assertKnown, buildPayload } from '@/lib/agent/expert/payload'
import { recordsToAsk } from '@/lib/agent/expert/records'
import { complete, LACKING } from './plants'
import { BAD, goodReply, RECORDED } from './replies'

const payloadOf = (f: PlantFacts) => buildPayload(f, possibleChanges(f), recordsToAsk(f))
const thin = () => { const f = complete(); LACKING[13](f); return f }
const reply = (json: unknown): Reply => ({ json, servedBy: RECORDED, tokensIn: 0, tokensOut: 0 })

describe('what is sent', () => {
  it('is only labels, numbers and words written in this repository', () => {
    for (const f of [complete(), thin(), ...Object.values(LACKING).map((spoil) => { const g = complete(); spoil(g); return g })]) expect(() => assertKnown(payloadOf(f))).not.toThrow()
  })
  it('refuses to send anything else, and says where without repeating it', () => {
    const p = payloadOf(complete()) as any
    const spoil: Array<[string, (q: any) => void]> = [
      ['a customer in a step', (q) => { q.steps[0].kind = 'Weld frames for Boeing' }], ['a person in a chemical', (q) => { q.chemicals[0].what = "Maria Lopez's degreaser" }],
      ['a supplier in a change', (q) => { q.changes[1].what += ' (Duke Energy)' }], ['a new field', (q) => { q.plant.note = 'call Bob' }], ['a file name', (q) => { q.energy[0].what = 'Acme_bills_JSmith.xlsx' }],
    ]
    for (const [name, change] of spoil) {
      const q = structuredClone(p); change(q)
      expect(() => expertRequest(q), name).toThrow(/^Nothing was sent: /)
      try { expertRequest(q) } catch (e) { expect((e as Error).message).not.toMatch(/Boeing|Maria|Duke|Bob|Smith/) }
    }
  })
  it('never carries the year, the grid region or where a figure was read', () => {
    const text = JSON.stringify(expertRequest(payloadOf(complete())).messages)
    for (const w of ['2024', 'row 2', 'UN1268', 'Mineral spirits', 'made-up']) expect(text).not.toContain(w)
  })
})

describe('the grounding check', () => {
  const p = payloadOf(thin())
  it('takes a good recorded reply', () => expect(ground(goodReply(p), p)).toMatchObject({ ok: true, refused: [] }))
  it('refuses a reply that speaks of a list of machines the plant has not given', () => {
    const f = thin(); f.machines = { count: 0, withPower: 0, withHours: 0 }
    const q = payloadOf(f), r = goodReply(q); r.picks[1].why = 'The equipment list shows old lamps.'
    expect(ground(r, q).refused.join(' ')).toMatch(/a list of machines, a record the plant has not given/)
  })
  it('lets the reason for asking for a record name that record, and only there', () => {
    const f = thin(); f.machines = { count: 0, withPower: 0, withHours: 0 }; f.countsMade = false
    const q = payloadOf(f), id = (what: string) => q.missing_records.find((r) => r.what === what)!.id
    const ask = (what: string, why: string) => ground({ ...goodReply(q), records: [{ record: id(what), why }] }, q).refused.join(' ')
    expect(ask('A list of your machines', 'An equipment list would show which machine each change is for.')).toBe('')
    expect(ask('A list of your machines', 'An equipment list would show the boilers.')).toMatch(/^R\d+: its reason speaks of boilers and steam/)
    expect(ask('A list of your machines', 'The maintenance log would show which machine each change is for.')).toMatch(/a record it was not given/)
    expect(ask('A count of what you made', 'Production records would show it.')).toBe('')
    expect(ask('A count of what you made', 'With an equipment list this would say more.')).toMatch(/a list of machines, a record the plant has not given/)
  })
  for (const [name, spoil, says] of BAD) it(`refuses ${name}, and says why`, () => {
    const r = ground(spoil(structuredClone(goodReply(p)), p), p)
    expect(r.ok).toBe(false)
    expect(r.output).toBeUndefined()
    expect(r.refused.join(' ')).toMatch(says)
  })
})

describe('asking', () => {
  const p = payloadOf(thin()), bad = () => { const r = goodReply(p); r.picks[1].why = 'It saves $5,000.'; return r }
  it('asks once more with the reasons, and takes the mended reply', async () => {
    const sent: string[] = [], queue = [bad(), goodReply(p)]
    const a = await askExpert(p, async (q) => { sent.push(q.messages[0].content); return reply(queue.shift()) })
    expect(a.askedAgain).toBe(true)
    expect(a.output.picks).toHaveLength(goodReply(p).picks.length)
    expect(sent).toHaveLength(2)
    expect(sent[1].startsWith(sent[0])).toBe(true)
    expect(sent[1].slice(sent[0].length)).toMatch(/its reason carries a figure/)
    expect(sent[1]).not.toContain('5,000')
  })
  it('keeps nothing after a second refusal, and never asks a third time', async () => {
    let n = 0
    await expect(askExpert(p, async () => { n++; return reply(bad()) })).rejects.toThrow(/refused twice, so nothing of it is kept/)
    expect(n).toBe(2)
  })
})
