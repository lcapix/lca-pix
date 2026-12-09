/**
 * The product model in Postgres (migrate-233, redesign stage B3): the
 * acceptance cases saved, loaded back and evaluated give the same numbers as
 * the engine in memory (tests/acceptance); the database refuses what the
 * model may never hold; a frozen run stays frozen; another organisation sees
 * nothing; a labour item can be priced by Books' rate card. Each case is its
 * own company, as it would be: an item name is unique within a company.
 */
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { connect, rows } from './support/db'
import { createAccount } from './support/world'
import { seedSite } from '@/lib/ledger/sites'
import { evaluate } from '@/lib/model/engine'
import { freezeRun, loadModel, saveModel } from '@/lib/model/store'
import type { Model, ProductResult } from '@/lib/model/types'
import { bracketModel } from '../acceptance/cases/bracket'
import { wv0661Model } from '../acceptance/cases/wv0661'
import { roverModel } from '../acceptance/cases/rover'

type Conn = Awaited<ReturnType<typeof connect>>
let conn: Conn
let userId = 0

async function inOrg<T>(org: number, fn: () => Promise<T>): Promise<T> {
  await conn.beginTransaction()
  try {
    await conn.query(`SELECT set_config('app.org_id', ?, true), set_config('app.user_id', ?, true)`, [String(org), String(userId)])
    const out = await fn()
    await conn.commit()
    return out
  } catch (e) {
    await conn.rollback().catch(() => {})
    throw e
  }
}
const c = () => conn as any

/** A company with a site (work centres become its cost centres). */
async function newOrg(label: string): Promise<number> {
  const user = await createAccount(conn, label)
  userId ||= user
  const org = Number((await rows(conn, `SELECT current_org_id FROM account WHERE id = ?`, [user]))[0].current_org_id)
  await inOrg(org, () => seedSite(c(), org))
  return org
}

/** The numbers a result is judged by, compared exactly (to the engine's 8 places). */
function numbers(res: ProductResult) {
  return {
    cost: res.cost,
    kg: res.kg,
    mass: res.massKg,
    byRule: res.kgByRule,
    ops: res.operations.map((o) => [o.seq, o.name, o.cost, o.kg]),
    notCounted: res.notCounted.map((i) => i.label).sort(),
  }
}

async function roundTrip(org: number, model: Model, product: string) {
  const ids = await inOrg(org, () => saveModel(c(), org, model))
  const loaded = await inOrg(org, () => loadModel(c(), org, ids[product]))
  return { ids, loaded }
}

beforeAll(async () => {
  conn = await connect()
  // The app's role and its grants on every table, as a release applies them after the migrations (safe to run again).
  await conn.query(readFileSync(path.join(process.cwd(), 'db', 'pg', 'roles', 'app-role.sql'), 'utf8'))
})
afterAll(async () => {
  await conn?.end()
})

describe('saved, loaded and evaluated, the numbers do not move', () => {
  it('the bracket: $2.5367, 1.952 kg (R1: USLCI cold-rolled steel; R4: the US average as CO2e), each operation, the tab and tape not counted', async () => {
    const org = await newOrg('pm-bracket')
    const { ids, loaded } = await roundTrip(org, bracketModel(), 'bracket')
    const after = evaluate(loaded, String(ids.bracket), { asOf: '2026-11-13' })
    expect(numbers(after)).toEqual(numbers(evaluate(bracketModel(), 'bracket', { asOf: '2026-11-13' })))
    expect(after.cost.startsWith('2.5366')).toBe(true)
    expect(after.operations.map((o) => o.name)).toEqual(['Cut blank', 'Weld tab', 'Powder coat and cure', 'Pack and ship'])
  })
  it("WV0661's unit: 76.58 kg and $19.4519, with the FY2024 recipe found by date", async () => {
    const org = await newOrg('pm-wv0661')
    const { ids, loaded } = await roundTrip(org, wv0661Model(), 'unit')
    expect(numbers(evaluate(loaded, String(ids.unit), { asOf: '2024-06-30' }))).toEqual(numbers(evaluate(wv0661Model(), 'unit', { asOf: '2024-06-30' })))
  })
  const corpus = path.resolve(process.cwd(), '..', 'corpus', 'bom', 'nasa-jpl-osr-gobilda')
  it.skipIf(!existsSync(corpus))('the rover (made sub-items, packs, weights, two price dates), where the corpus is here', async () => {
    const org = await newOrg('pm-rover')
    const model = roverModel()
    const { ids, loaded } = await roundTrip(org, model, 'rover')
    for (const asOf of ['2026-11-01', '2026-11-13']) expect(numbers(evaluate(loaded, String(ids.rover), { asOf }))).toEqual(numbers(evaluate(model, 'rover', { asOf })))
  })
})

describe('the database refuses what the model may never hold', () => {
  let org: number
  let recipe: number
  let made: number
  let otherRecipeOp: number
  let steel: number
  beforeAll(async () => {
    org = await newOrg('pm-refusals')
    steel = (await inOrg(org, () => saveModel(c(), org, { items: { steel: bracketModel().items.steel }, recipes: {} }))).steel
    await inOrg(org, async () => {
      made = Number((await c().query(`INSERT INTO stock_items (org_id, item_name, stock_unit, category, stocked) VALUES (?, 'Refusal product', 'piece', 'made', false)`, [org]))[0].insertId)
      recipe = Number((await c().query(`INSERT INTO recipes (org_id, item_id, version, valid_from, base_quantity, source) VALUES (?, ?, '1', '2026-01-01', 1, 'test')`, [org, made]))[0].insertId)
      const other = Number((await c().query(`INSERT INTO stock_items (org_id, item_name, stock_unit, category, stocked) VALUES (?, 'Another product', 'piece', 'made', false)`, [org]))[0].insertId)
      const otherRecipe = Number((await c().query(`INSERT INTO recipes (org_id, item_id, version, base_quantity, source) VALUES (?, ?, '1', 1, 'test')`, [org, other]))[0].insertId)
      otherRecipeOp = Number((await c().query(`INSERT INTO operations (org_id, recipe_id, seq, operation_name) VALUES (?, ?, 10, 'Other op')`, [org, otherRecipe]))[0].insertId)
    })
  })
  const addInput = (opId: number | null, kind: string) =>
    inOrg(org, () => c().query(
      `INSERT INTO recipe_inputs (org_id, recipe_id, operation_id, item_id, label, kind, quantity, unit, source, source_kind) VALUES (?, ?, ?, ?, 'x', ?, 1, 'kg', 'test', 'typed')`,
      [org, recipe, opId, steel, kind],
    ))
  it('a driver with no operation', async () => {
    await expect(addInput(null, 'driver')).rejects.toThrow(/check/i)
  })
  it("an input on another recipe's operation", async () => {
    await expect(addInput(otherRecipeOp, 'component')).rejects.toThrow(/foreign key/i)
  })
  it('two recipe versions of one item in force on the same date', async () => {
    await expect(inOrg(org, () => c().query(`INSERT INTO recipes (org_id, item_id, version, valid_from, base_quantity, source) VALUES (?, ?, '2', '2026-06-01', 1, 'test')`, [org, made]))).rejects.toThrow(/already has a recipe/)
  })
  it('two prices of one item per the same unit in force on the same date', async () => {
    await expect(inOrg(org, () => c().query(`INSERT INTO item_prices (org_id, item_id, price, per_unit, source, source_kind) VALUES (?, ?, 2, 'kg', 'test', 'typed')`, [org, steel]))).rejects.toThrow(/already has a price/)
  })
  it('an item that is not stock moved into stores', async () => {
    const loc = await inOrg(org, async () => {
      const [gen] = await rows(conn, `SELECT cost_center_id FROM cost_centers WHERE org_id = ? ORDER BY cost_center_id LIMIT 1`, [org])
      return Number((await c().query(`INSERT INTO stock_locations (org_id, location_name, cost_center_id) VALUES (?, 'Stores', ?)`, [org, gen.cost_center_id]))[0].insertId)
    })
    // Every column the move needs is given, so the only thing that can refuse it is the item not being stock.
    await expect(inOrg(org, () => c().query(
      `INSERT INTO stock_moves (org_id, item_id, location_id, move_date, kind, entered_quantity, entered_unit, quantity) VALUES (?, ?, ?, '2026-11-13', 'receipt', 1, 'kg', 1)`,
      [org, steel, loc],
    ))).rejects.toThrow(/is not stock/)
  })
})

describe('frozen runs, isolation and reuse', () => {
  let org: number
  let other: number
  let bracketId: number
  beforeAll(async () => {
    org = await newOrg('pm-runs')
    other = await newOrg('pm-other')
    bracketId = (await roundTrip(org, bracketModel(), 'bracket')).ids.bracket
  })
  it('forced red: one stored quantity changed in the database moves the loaded result (steel 0.80 to 0.81 kg: 0.01 x 1.97347326 = +0.0197347326 kg)', async () => {
    const before = evaluate(await inOrg(org, () => loadModel(c(), org, bracketId)), String(bracketId), { asOf: '2026-11-13' })
    await inOrg(org, () => c().query(`UPDATE recipe_inputs SET quantity = 0.81 WHERE org_id = ? AND label = 'Steel sheet 2 mm'`, [org]))
    const after = evaluate(await inOrg(org, () => loadModel(c(), org, bracketId)), String(bracketId), { asOf: '2026-11-13' })
    await inOrg(org, () => c().query(`UPDATE recipe_inputs SET quantity = 0.80 WHERE org_id = ? AND label = 'Steel sheet 2 mm'`, [org]))
    // The result gives kg to 8 places, so the difference is read to 8.
    expect(Number(after.kg) - Number(before.kg)).toBeCloseTo(0.01973473, 8)
  })
  it('a frozen run keeps its result and refuses to change', async () => {
    const loaded = await inOrg(org, () => loadModel(c(), org, bracketId))
    const run = await inOrg(org, () => freezeRun(c(), org, userId, evaluate(loaded, String(bracketId), { asOf: '2026-11-13' })))
    const [kept] = await inOrg(org, () => rows(conn, `SELECT cost, kg_co2e, result->>'asOf' AS as_of FROM product_runs WHERE run_id = ?`, [run]))
    expect([kept.cost.startsWith('2.5366'), kept.kg_co2e.startsWith('1.95166783'), kept.as_of]).toEqual([true, true, '2026-11-13'])
    await expect(inOrg(org, () => c().query(`UPDATE product_runs SET cost = 0 WHERE run_id = ?`, [run]))).rejects.toThrow(/frozen/)
  })
  // As the app connects (lcapix_app: no superuser, no BYPASSRLS), not as the tests' owner, which row-level security does not bind.
  const asApp = async (as: number) => {
    await conn.beginTransaction()
    try {
      await conn.query(`SET LOCAL ROLE lcapix_app`)
      await conn.query(`SELECT set_config('app.org_id', ?, true), set_config('app.user_id', ?, true)`, [String(as), String(userId)])
      const counts: number[] = []
      for (const t of ['recipes', 'operations', 'recipe_inputs', 'item_prices', 'item_factors', 'product_runs'])
        counts.push(Number((await rows(conn, `SELECT count(*) AS n FROM ${t} WHERE org_id = ?`, [org]))[0].n))
      await conn.commit()
      return counts
    } catch (e) {
      await conn.rollback().catch(() => {})
      throw e
    }
  }
  it("another organisation sees none of this organisation's product model; this one sees its own", async () => {
    expect(await asApp(other)).toEqual([0, 0, 0, 0, 0, 0])
    // 1 recipe, 4 operations, 13 inputs (4 + 4 + 3 + 2), 7 prices (the tape has none), 5 factor links (labour has none), 1 run.
    expect(await asApp(org)).toEqual([1, 4, 13, 7, 5, 1])
  })
  it("a labour item is priced by Books' labour rate card, by version date", async () => {
    const card = await newOrg('pm-card')
    const model = bracketModel()
    model.items.welder.prices = []
    const ids = await inOrg(card, () => saveModel(c(), card, model))
    await inOrg(card, async () => {
      const cardId = Number((await c().query(`INSERT INTO rate_cards (org_id, card_kind, card_name, occupation_code) VALUES (?, 'labor', 'Welders', '51-4121')`, [card]))[0].insertId)
      const v = Number((await c().query(`INSERT INTO rate_card_versions (org_id, rate_card_id, valid_from, source) VALUES (?, ?, '2025-05-01', 'BLS OEWS May 2025, 51-4121 mean hourly wage')`, [card, cardId]))[0].insertId)
      await c().query(`INSERT INTO rate_card_parts (org_id, version_id, part_kind, price, per_unit) VALUES (?, ?, 'wage', 27.29, 'h')`, [card, v])
      await c().query(`UPDATE stock_items SET rate_card_id = ? WHERE item_id = ?`, [cardId, ids.welder])
    })
    const res = evaluate(await inOrg(card, () => loadModel(c(), card, ids.bracket)), String(ids.bracket), { asOf: '2026-11-13' })
    expect(res.cost.startsWith('2.5366')).toBe(true)
    expect(res.operations[1].inputs.find((i) => i.label === 'Labour, weld')!.price?.source.label).toBe('BLS OEWS May 2025, 51-4121 mean hourly wage')
  })
})
