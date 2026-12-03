// The shapes the /api/books routes accept and answer (V2 Phase 2c), kept out
// of the route files (a Next.js route file exports only its handlers).

import { z } from 'zod'
import { COST_CATEGORY_IDS, type CashFlowClass } from './starting-chart'

const CASH_FLOW_CLASSES = ['cash', 'operating', 'operating_working_capital', 'non_cash_expense', 'gain_or_loss', 'investing', 'financing'] as [
  CashFlowClass,
  ...CashFlowClass[],
]

const zodMessage = (e: z.ZodError) => {
  const issue = e.issues[0]
  return `${issue?.path.join('.') || 'body'}: ${issue?.message ?? 'invalid'}`
}

/** The body's first problem as "path: message", or null when it parses. */
export function parseBody<T>(schema: z.ZodType<T>, body: unknown): { ok: true; data: T } | { ok: false; error: string } {
  const r = schema.safeParse(body)
  return r.success ? { ok: true, data: r.data } : { ok: false, error: zodMessage(r.error) }
}

export const AccountBody = z
  .object({
    account_number: z.string().trim().min(1).max(20),
    account_name: z.string().trim().min(1).max(120),
    account_type: z.enum(['asset', 'liability', 'equity', 'income', 'expense']),
    /** Defaults to the type's side; a contra account names the other one. */
    normal_balance: z.enum(['debit', 'credit']).optional(),
    gaap_element: z.string().regex(/^[A-Z][A-Za-z0-9]{1,149}$/, 'a US GAAP taxonomy element name, such as AccountsPayableCurrent').nullable().optional(),
    form_1125a_line: z.union([z.literal(2), z.literal(3), z.literal(4), z.literal(5)]).nullable().optional(),
    /** What kind of cost this is. Only an income or expense account may carry one. */
    cost_category: z.enum(COST_CATEGORY_IDS).nullable().optional(),
  })
  .strict()


export const AccountPatch = z
  .object({
    account_name: z.string().trim().min(1).max(120).optional(),
    gaap_element: z.string().regex(/^[A-Z][A-Za-z0-9]{1,149}$/, 'a US GAAP taxonomy element name, such as AccountsPayableCurrent').nullable().optional(),
    form_1125a_line: z.union([z.literal(2), z.literal(3), z.literal(4), z.literal(5)]).nullable().optional(),
    cost_category: z.enum(COST_CATEGORY_IDS).nullable().optional(),
    /** ASC 230 class. Empty clears it, and the cash-flow statement then lists the account. */
    cash_flow_class: z.enum(CASH_FLOW_CLASSES).nullable().optional(),
    /** Retire an account (false) or bring it back; its number and history stay. */
    is_active: z.boolean().optional(),
  })
  .strict()

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'a date as YYYY-MM-DD')
/** Cents as text or a number: "120.40", 120.4. lib/ledger/books checks the places. */
const amount = z.union([z.string().regex(/^\d+(\.\d+)?$/, 'an amount such as 120.40'), z.number().nonnegative()])

export const EntryBody = z
  .object({
    posting_date: date,
    memo: z.string().max(500).nullable().optional(),
    document_id: z.number().int().positive().nullable().optional(),
    is_opening: z.boolean().optional(),
    /** For a posting into a closed period: the organisation's named role says why. */
    override_reason: z.string().trim().min(1).max(500).optional(),
    lines: z
      .array(
        z
          .object({
            account_id: z.number().int().positive(),
            /** None: the organisation's default cost centre. */
            cost_center_id: z.number().int().positive().nullable().optional(),
            job_id: z.number().int().positive().nullable().optional(),
            initiative_id: z.number().int().positive().nullable().optional(),
            debit: amount.optional(),
            credit: amount.optional(),
            currency: z.string().regex(/^[A-Z]{3}$/, 'a three-letter currency code').optional(),
            quantity: z.number().finite().nullable().optional(),
            unit: z.string().trim().min(1).max(20).nullable().optional(),
            kg_co2e: z.number().finite().nullable().optional(),
            memo: z.string().max(500).nullable().optional(),
            source_line_key: z.string().trim().min(1).max(200).nullable().optional(),
          })
          .strict(),
      )
      .min(2, 'an entry has at least two lines')
      .max(500),
  })
  .strict()

export const ReverseBody = z
  .object({
    posting_date: date,
    memo: z.string().max(500).optional(),
    override_reason: z.string().trim().min(1).max(500).optional(),
  })
  .strict()

/** Reopening a closed month takes a reason (migrate-217); closing may give one. */
export const PeriodPatch = z.object({ closed: z.boolean(), reason: z.string().trim().min(1).max(500).optional() }).strict()
/** The years the books can open (a fiscal year's twelve months). */
export const FIRST_YEAR = 1990
export const LAST_YEAR = 2100
export const YearBody = z.object({ year: z.number().int().min(FIRST_YEAR).max(LAST_YEAR) }).strict()
