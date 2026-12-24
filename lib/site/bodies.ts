/** What the refrigerant and activity routes accept (sprint V2, T4): typed, in the units written, amounts as text. */
import { z } from 'zod'
import { KG_PER } from '@/lib/carbon/refrigerants'
import { FREIGHT_MODES, TRIP_MODES } from '@/lib/carbon/transport'
import { isDate } from '@/lib/ledger/http'

const id = z.number().int().positive()
const day = z.string().refine(isDate, 'a date as YYYY-MM-DD')
const amount = z.string().trim().regex(/^\d{1,12}(\.\d{1,6})?$/, 'a number, such as 12.5').refine((x) => !/^0+(\.0+)?$/.test(x), 'more than zero')
const text = (n: number) => z.string().trim().min(1).max(n)

export const RefrigerantBody = z.object({
  facility_id: id, serviced_on: day, equipment: text(200), gas: text(60), quantity_added: amount,
  quantity_recovered: z.string().trim().regex(/^\d{1,12}(\.\d{1,6})?$/, 'a number, such as 2.5').nullable().optional(),
  unit: z.enum(Object.keys(KG_PER) as ['kg', 'lb', 'oz']), is_first_fill: z.boolean().optional(), invoice_number: text(60).nullable().optional(), source: text(255),
}).strict()

const common = { facility_id: id, happened_on: day, description: text(300).nullable().optional(), source: text(255) }
const far = { distance: amount, distance_unit: z.enum(['mile', 'km']) }
export const ActivityBody = z.discriminatedUnion('kind', [
  ...(['travel', 'commuting'] as const).map((k) => z.object({ kind: z.literal(k), ...common, mode: z.enum(TRIP_MODES), ...far, times: z.number().int().min(1).max(100000) }).strict()),
  ...(['freight_in', 'freight_out'] as const).map((k) => z.object({ kind: z.literal(k), ...common, mode: z.enum(FREIGHT_MODES), ...far, quantity: amount, quantity_unit: z.enum(['lb', 'kg', 'short ton', 'tonne']) }).strict()),
  z.object({
    kind: z.literal('chemical'), ...common, cas_number: z.string().trim().regex(/^(\d{2,7}-\d{2}-\d|[Nn]\d{3})$/, 'a CAS number such as 108-88-3, or an EPA category code such as N420'),
    chemical_use: z.enum(['manufactured', 'processed', 'otherwise_used']), quantity: amount, quantity_unit: z.enum(['lb', 'kg', 'g', 'short ton', 'tonne']), in_alloy: z.boolean().optional(),
  }).strict(),
] as any) as z.ZodType<any>
