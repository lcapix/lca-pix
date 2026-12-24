/**
 * R8, migration 297: the catalogue's impact methods. TRACI 2.1 and IPCC AR6 are the rows migration 283 loaded, untouched;
 * the methods the screens list are the methods the database holds, with every category and the publisher's terms.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { CATALOGUE_METHODS } from '@/lib/factors/impact-methods'
import { connect, rows } from './support/db'

let conn: Awaited<ReturnType<typeof connect>>
beforeAll(async () => { conn = await connect() })
afterAll(async () => { await conn?.end() })

describe('impact methods', () => {
  it('every method the screens know is in lcia_methods with its terms, and no other', async () => {
    const got = await rows<any>(conn, `SELECT method::text AS method, version, publisher, licence FROM lcia_methods`)
    expect(got.map((r) => r.method).sort()).toEqual(Object.keys(CATALOGUE_METHODS).sort())
    for (const r of got) {
      expect([r.version, r.publisher]).toEqual([(CATALOGUE_METHODS as any)[r.method].version, (CATALOGUE_METHODS as any)[r.method].publisher])
      expect(r.licence.trim().length).toBeGreaterThan(20)
    }
  })
  it('every dataset with carbon has every category of every method, none missing and none extra', async () => {
    const got = await rows<any>(conn, `SELECT method::text AS method, dataset_id, array_agg(category::text ORDER BY category::text COLLATE "C") AS cats FROM lci_dataset_impacts GROUP BY 1, 2`)
    // TRACI 2.1's own climate figure has been in the table since 283 and is shown nowhere: carbon is read at IPCC AR6.
    const listed = (m: string) => [...(CATALOGUE_METHODS as any)[m].categories.map((c: any) => c.code), ...(m === 'TRACI 2.1' ? ['gwp'] : [])].sort().join()
    const wrong = got.filter((r) => r.cats.join() !== listed(r.method))
    expect(wrong.slice(0, 3)).toEqual([])
    const n = Object.fromEntries((await rows<any>(conn, `SELECT method::text AS method, count(DISTINCT dataset_id)::int AS n FROM lci_dataset_impacts GROUP BY 1`)).map((r) => [r.method, r.n]))
    expect(n).toEqual({ 'IPCC AR6': 1489, 'TRACI 2.1': 1511, 'TRACI 2.2': 1511, 'ReCiPe 2016 (H)': 1511, 'EF 3.1': 1511, 'EN 15804+A2': 1511 })
  })
  it('TRACI 2.1 and IPCC AR6 hold what they held before 297, to the last digit', async () => {
    const [r] = await rows<any>(conn, `SELECT count(*)::int AS n, md5(string_agg(dataset_id || method || category || value::text, '|' ORDER BY dataset_id COLLATE "C", method COLLATE "C", category COLLATE "C")) AS sum FROM lci_dataset_impacts WHERE method::text IN ('TRACI 2.1', 'IPCC AR6')`)
    // Taken from a database migrated to 294, before 297 ran.
    expect(r).toEqual({ n: 15088, sum: 'd2653f089a1d3216b3c335d82f5144a5' })
  })
  it('a method not on the list is refused', async () => {
    await expect(rows(conn, `INSERT INTO lci_dataset_impacts (dataset_id, method, category, value) SELECT dataset_id, 'CML-IA', category, 1 FROM lci_dataset_impacts LIMIT 1`)).rejects.toThrow()
  })
})
