import { describe, expect, it } from 'vitest'
import { arcLabel, ITAC_ARC } from '@/lib/forecast/itac-codes'
import { cutIn, D, isOnce, resourceWords, type Cut } from '@/lib/forecast/changes'

describe("ITAC's own words for its codes (answer set itac-tt0355-gt1003.md, Decoded 2026-12-03)", () => {
  it('names a cut by its ARC wording with the page it is from; a code with none is "ITAC recommendation <code>", linked', () => {
    // 28 decoded 2026-12-03, plus 2.6211 from its page 2026-12-11 (CC0015 row 4).
    expect(Object.keys(ITAC_ARC)).toHaveLength(29)
    expect(arcLabel('2.6211').words).toBe('Conserve energy by efficient use of vending machines')
    expect(arcLabel(2.4146)).toEqual({ words: 'Use adjustable frequency drive or multiple speed motors on existing system', source: 'https://itac.university/index/arc/2.4146', decoded: true })
    // The books keep ARC as a number: four places come back (2.711 is ITAC's 2.7110).
    expect(arcLabel('2.711')).toEqual({ words: 'ITAC recommendation 2.7110', source: 'https://itac.university/index/arc/2.7110', decoded: false })
  })

  it('R1 is personnel changes and R6 one-time revenue or avoided cost; any other undefined code stays its code', () => {
    expect([resourceWords('R1'), resourceWords('R6'), resourceWords('R9')]).toEqual(['personnel changes', 'one-time revenue or avoided cost', 'ITAC code R9 (not defined in the file)'])
    expect([isOnce('R6'), isOnce('R1'), isOnce('EC')]).toEqual([true, false, false])
  })

  it('the forecast, made from the energy bills, moves only by what a cut saves on them', () => {
    const cut: Cut = {
      initiativeId: 1, inService: null, status: 'approved',
      lines: [
        { code: 'EC', words: 'electricity used', quantity: '1000', unit: 'kWh', saved: '100', method: 'as its source states' },
        { code: 'R1', words: 'personnel changes', quantity: null, unit: null, saved: '-50', method: 'as its source states' },
        { code: 'R6', words: 'one-time revenue or avoided cost', quantity: null, unit: null, saved: '200', method: 'as its source states' },
      ],
    }
    const x = cutIn(cut, D(1), {})
    expect([x.saved.toString(), x.savedElectricity.toString()]).toEqual(['100', '100'])
  })
})
