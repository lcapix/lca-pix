/**
 * Layer 5's item matching (stage C2, decided after the C2.4 bake-off): code, saved match, spelling at 0.70, then a
 * question where meaning only proposes. The live run on the rover's names is tests/answers/matching.test.ts.
 */
import { describe, expect, it } from 'vitest'
import { matchItems, type Candidate } from '@/lib/intake/match'
import { ServicesUnavailableError } from '@/lib/services/client'

// goBILDA page titles as candidates (two of the 58).
const candidates: Candidate[] = [
  { id: 'screw-8', name: 'M4 x 0.7mm Zinc-Plated Socket Head Screw (8mm Length) - 25 Pack - goBILDA®', code: '2800-0004-0008' },
  { id: 'screw-20', name: '2800 Series Zinc-Plated Steel Socket Head Screw (M4 x 0.7mm, 20mm Length) - 25 Pack - goBILDA®', code: '2800-0004-0020' },
]
/** An embedder that thinks every name means the 20 mm screw: the bake-off's failure, on purpose. */
const wrongMeaning = async (texts: string[]) => texts.map((t) => (t.includes('20mm') || !t.includes('goBILDA') ? [1, 0] : [0, 1]))

describe('matchItems', () => {
  it('matches by exact code first, whatever the name says', async () => {
    const r = await matchItems([{ ref: 'row 2', name: 'something else entirely', code: '2800-0004-0008' }], candidates)
    expect(r.matched).toEqual([{ ref: 'row 2', id: 'screw-8', by: 'code' }])
    expect(r.question).toBeNull()
  })

  it('takes a saved match next', async () => {
    const r = await matchItems([{ ref: 'row 3', name: 'M4x8 socket screws' }], candidates, { saved: (n) => (n === 'M4x8 socket screws' ? 'screw-8' : undefined) })
    expect(r.matched[0]).toMatchObject({ id: 'screw-8', by: 'saved' })
  })

  it('never takes a match by meaning: a name spelling cannot place goes into the question, with meaning only proposing', async () => {
    const r = await matchItems([{ ref: 'row 4', name: 'M4x8 socket screws' }], candidates, { embed: wrongMeaning })
    expect(r.matched).toEqual([])
    expect(r.question?.code).toBe('match_item')
    expect(r.question?.covers).toEqual(['row 4'])
    expect(r.question?.proposals?.['row 4'].value).toBe('screw-20')
    expect(r.question?.proposals?.['row 4'].reason).toMatch(/not taken until you confirm/)
  })

  it('still asks, and says there are no proposals, when the services are down', async () => {
    const down = async () => { throw new ServicesUnavailableError('http://127.0.0.1:8765') }
    const r = await matchItems([{ ref: 'row 4', name: 'M4x8 socket screws' }], candidates, { embed: down })
    expect(r.question?.covers).toEqual(['row 4'])
    expect(r.question?.proposals).toBeUndefined()
    expect(r.question?.text).toMatch(/No proposals: the local services are not running/)
  })
})
