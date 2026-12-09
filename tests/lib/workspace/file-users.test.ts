/**
 * R5 (doc 14): Records' "used by" names what really uses a file. CC0015 loaded through Records showed a production log
 * "used by nothing yet" while both products took their share of the site's energy through it, the plant's own
 * routing-and-parts workbook "used by nothing yet" while its two tabs built both products, and the ITAC cuts put in the
 * plan "used by Site". A list request loads no file's lines (linesFor), so the log's products come from the site's
 * loaded production rows, by the file row each came from; reading the lines here would throw in the app.
 */
import { describe, expect, it } from 'vitest'
import { fileUsers, withoutLines } from '@/lib/workspace/files'

const P1 = 'Aerospace filtration, product 1', P2 = 'Aerospace filtration, product 2'
// Each file as a list request loads it: its lines not loaded (the app's own withoutLines), so reading them throws.
const file = (name: string, kind: string, over: any = {}) => withoutLines({
  id: name, name, usedBy: [], books: undefined,
  result: { kind: { value: kind }, status: 'stated', asked: [], read: { lines: [], totals: {}, values: { n: 1 }, flags: [], questions: [] } },
  ...over,
} as any, 2)
const share = { year: 2023 }
const ws = (files: any[], over: any = {}) => ({
  files,
  products: [{ id: 'p1', name: P1, siteShare: share }, { id: 'p2', name: P2, siteShare: share }, { id: 'p3', name: 'Not made this year' }],
  site: { made: [
    { name: P1, quantity: '45600', unit: 'pieces', year: 2023, row: 'CC0015-production-simulated.xlsx, row 4' },
    { name: P2, quantity: '30400', unit: 'pieces', year: 2023, row: 'CC0015-production-simulated.xlsx, row 5' },
    { name: 'Aeorspace Filtration', quantity: '76000', unit: null, year: 2023, row: 'CC0015-annual-records.xlsx › Production.csv, row 2' },
  ] },
  ...over,
}) as any
const names = new Map([['p1', P1], ['p2', P2]])

describe("Records' used by (R5)", () => {
  it('a production log: the products whose share of the site\'s energy its rows give the units for, without its lines', () => {
    const log = file('CC0015-production-simulated.xlsx', 'production_log')
    expect(fileUsers(ws([log]), log, names)).toEqual([P1, P2])
  })
  it('another log names only its own rows\' products (a product that carries no share is not named)', () => {
    const tab = file('CC0015-annual-records.xlsx › Production.csv', 'production_log')
    expect(fileUsers(ws([tab]), tab, names)).toEqual([])
  })
  it('a workbook: what uses its tabs', () => {
    const book = file('CC0015-routing-parts-simulated.xlsx', 'workbook')
    const routing = file('CC0015-routing-parts-simulated.xlsx › Routing.csv', 'routing', { usedBy: ['p1', 'p2'] })
    const parts = file('CC0015-routing-parts-simulated.xlsx › Parts.csv', 'bom', { usedBy: ['p1', 'p2'] })
    expect(fileUsers(ws([book, routing, parts]), book, names)).toEqual([P1, P2])
  })
  it('a list of cuts put in the plan: Plan; one not put in yet: nothing', () => {
    expect(fileUsers(ws([]), file('CC0015-recommendations.xlsx', 'recommendations', { books: { becomes: 'plan', status: 'approved', postedId: 7 } }), names)).toEqual(['Plan'])
    expect(fileUsers(ws([]), file('CC0015-recommendations.xlsx', 'recommendations'), names)).toEqual([])
  })
  it("bills posted: Site, so a workbook whose Energy tab is posted says Site too", () => {
    const book = file('CC0015-annual-records.xlsx', 'workbook')
    const energy = file('CC0015-annual-records.xlsx › Energy.csv', 'utility_bill', { books: { becomes: 'bill', status: 'approved', postedId: 9 } })
    const prod = file('CC0015-annual-records.xlsx › Production.csv', 'production_log')
    expect(fileUsers(ws([book, energy, prod]), energy, names)).toEqual(['Site'])
    expect(fileUsers(ws([book, energy, prod]), book, names)).toEqual(['Site'])
  })
})
