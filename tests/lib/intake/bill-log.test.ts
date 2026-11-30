/**
 * A log of bills (Excel fix 2), on a real one: NYCHA's 12 electricity bills for one meter in 2024 (NYC Open Data,
 * tests/fixtures/bills). The answer set was worked from the file before the reader was written: 12 bills, 1,669,416 kWh,
 * $272,765.48 (energy $86,598.55, demand $35,406.35 on 3,176.32 kW, other $150,760.58), one estimated (July to August),
 * the last one 20 Dec 2024 to 23 Jan 2025.
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { answer, intake, type IntakeContext } from '@/lib/intake'

const FILE = path.join(process.cwd(), 'tests/fixtures/bills/nycha-electric-bills-holmes-towers-2024.csv')
const context = (): IntakeContext => {
  const mem = new Map<string, string>()
  return { company: 'c', kept: new Set(), memory: { get: (c, l, q) => mem.get(`${c}|${l}|${q}`), set: (c, l, q, a) => void mem.set(`${c}|${l}|${q}`, a) } }
}
/** The file as Excel shows its dates in the US (1/23/2024): the same bills, the dates written month first. */
const usDates = (csv: string) => csv.replace(/"(\d{4})-(\d{2})-(\d{2})T00:00:00\.000"/g, (_, y, m, d) => `"${Number(m)}/${Number(d)}/${y}"`)

async function confirmed(buf: Buffer, name: string) {
  const ctx = context()
  const first = await intake(buf, name, ctx)
  const q = first.asked.find((x) => x.code === 'confirm_columns')!
  answer(ctx, first, { confirm_columns: q.proposed })
  return { first, q, read: await intake(buf, name, { ...ctx, kept: new Set() }) }
}

describe('a log of bills', () => {
  it('is proposed as utility bills, not surely: held until the person confirms its columns, each proposed from its header', async () => {
    const { first, q } = await confirmed(readFileSync(FILE), 'nycha.csv')
    expect([first.kind.value, first.kind.sure, first.status, first.read.lines.length]).toEqual(['utility_bill', false, 'held', 0])
    expect(JSON.parse(q.proposed).roles).toEqual({
      vendor_name: 'vendor', umis_bill_id: 'bill_number', service_start_date: 'period_start', service_end_date: 'period_end',
      meter_number: 'meter_number', estimated: 'estimated', current_charges: 'amount', consumption_kwh: 'quantity',
      kwh_charges: 'energy_amount', consumption_kw: 'demand_kw', kw_charges: 'demand_amount', other_charges: 'other_amount',
    })
  })

  it('once confirmed, reads one bill a row: the answer set worked from the file', async () => {
    const { read } = await confirmed(readFileSync(FILE), 'nycha.csv')
    const lines = read.read.lines.map((l) => l.fields as Record<string, any>)
    expect([read.status, lines.length, read.read.totals, read.read.values.unit, read.read.flags]).toEqual(['stated', 12, { quantity: 1669416, amount: 272765.48 }, 'kWh', []])
    const sum = (k: string) => Math.round(lines.reduce((s, l) => s + Number(l[k] ?? 0), 0) * 100) / 100
    expect([sum('energy_amount'), sum('demand_amount'), sum('demand_kw'), sum('other_amount')]).toEqual([86598.55, 35406.35, 3176.32, 150760.58])
    expect(lines[0]).toEqual({
      bill_date: '2024-02-22', period_start: '2024-01-23', period_end: '2024-02-22', bill_number: '13674495', vendor: 'NEW YORK POWER AUTHORITY',
      meter_number: '4496525', quantity: 116927, unit: 'kWh', demand_kw: 208.64, energy_amount: 5900.14, demand_amount: 2299.21, other_amount: 9939.35, amount: 18138.7, estimated: 'no',
    })
    expect([lines[11].period_start, lines[11].period_end, lines[11].bill_date]).toEqual(['2024-12-20', '2025-01-23', '2025-01-23'])
    expect(lines.filter((l) => l.estimated === 'yes').map((l) => l.period_start)).toEqual(['2024-07-22'])
  })

  it('reads dates as Excel shows them in the US (1/23/2024): the column settles month first, the same bills', async () => {
    const { read } = await confirmed(Buffer.from(usDates(readFileSync(FILE, 'utf8'))), 'nycha-us.csv')
    expect(read.read.lines.map((l) => l.fields.bill_date)).toEqual(['2024-02-22', '2024-03-22', '2024-04-22', '2024-05-21', '2024-06-20', '2024-07-22', '2024-08-20', '2024-09-19', '2024-10-18', '2024-11-19', '2024-12-20', '2025-01-23'])
    expect(read.read.flags).toEqual([])
  })
})
