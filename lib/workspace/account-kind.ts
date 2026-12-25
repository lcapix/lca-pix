/**
 * T9: what an account of the plant's books is: income, a cost, or a balance (what the company has, owes or is worth).
 *
 * A profit and loss holds income and costs only, so there a line that is not income is a cost. A whole ledger, a journal
 * or a trial balance also holds the bank, what customers and suppliers owe, tax and equity, and adds up to zero: what is
 * left of it once sales are set aside always comes to the sales, so nothing in it may be called a cost because it is
 * left over. There an account is a cost when the file's own type says so, or when a person placed it (Plant map, Pools).
 *
 * Rules by words only. The total of a file decides nothing here. Pure.
 */
export type AccountKind = 'income' | 'cost' | 'balance'
export interface AccountLine { name: string; type?: unknown; amount: string | number }

const words = (s: unknown) => ` ${String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()} `

/** The kind the file's own type gives an account; null when there is none, or its word is not one of these. */
export function kindOfType(type: unknown): AccountKind | null {
  const t = words(type)
  // Which statement an account is on does not say whether it is income or a cost.
  if (!t.trim() || / (income statement|profit (and )?loss|p l) /.test(t)) return null
  if (/ costs? of /.test(t)) return 'cost'
  if (/ (assets?|liability|liabilities|equity|receivables?|payables?|debtors?|creditors?|prepaid|prepayments?|accrued|accumulated|inventor(y|ies)|retained|fund balances?|net position|balance sheet|(in|at) (hand|bank)) /.test(t)) return 'balance'
  if (/^ (banks?|cash|(bank|cash) and (bank|cash)|bank accounts?|credit cards?|loans?|stock|capital( accounts?)?|current year earnings) $/.test(t)) return 'balance'
  if (/ (expenses?|expenditures?|costs?|overheads?|depreciation|purchases?) /.test(t)) return 'cost'
  if (/ (incomes?|revenues?|sales|turnover) /.test(t)) return 'income'
  return null
}

/** Income in a profit and loss: its type says so, or, with no type, its name does. */
export const income = (type: unknown, name: string) => (type != null && String(type).trim() !== '' ? /\b(income|revenue)\b/i.test(String(type)) : /\b(sales|revenue|turnover)\b/i.test(name))

/** A name that is plainly what the company sold ("Product Sales"), and not a cost, a tax or a debt that names it ("Cost of sales"). */
const soldName = (name: string) => / (sales|revenues?|turnover) /.test(words(name))
  && !/ (costs? of|expenses?|salar(y|ies)|wages|payroll|commissions?|travel|tax(es)?|deferred|unearned|receivables?|payables?|returns?|allowances?|discounts?|non revenues?) /.test(words(name))

/** Words only an account of what a company has or owes carries, whatever else its name says. */
const HELD = / (receivables?|payables?|retained earnings|fund balances?|net position|suspense|undeposited funds|accumulated (depreciation|amorti[sz]ation)|clearing (account|acct)|(prepaid|accrued) (expenses?|liabilities)|(deferred|unearned) (revenues?|income)) /
/** Words such an account often carries, when nothing in the name says it is a cost ("Bank", not "Bank charges"). */
const OFTEN_HELD = / (cash|banks?|equity|inventor(y|ies)|prepaid|prepayments?|accrued|deferred|unearned|loans?|vat|gst|tax received|tax paid) /
const OWNED = /^ (land|buildings?|land and buildings?|(plant and )?machinery|(machinery|plant) and equipment|equipment|vehicles?|furniture|furniture and (fixtures|fittings)|leasehold improvements|fixed assets) $/
const COSTISH = / (charges?|fees?|expenses?|expenditures?|costs?|discounts?|donations?|contributions?|interest|taxes|wages|salar(y|ies)|insurance|commissions?|services?|repairs?|maintenance|loss(es)?|write offs?|written off|adjustments?|short|shortages?|over) /

/** An account whose plain name is something the company has or owes: the bank, receivables, payables, a loan, equity. */
export const heldName = (name: string) => HELD.test(words(name)) || (OFTEN_HELD.test(words(name)) && !COSTISH.test(words(name)))

/**
 * Whether a file is a whole ledger, a journal or a trial balance, not a profit and loss: it was read as one (debits and
 * credits), a type names something the company has or owes, or, with no types, two accounts are plainly named so. Stock
 * says nothing: a profit and loss has it too, in its cost of goods sold.
 */
export function wholeLedger(lines: AccountLine[], readAsLedger: boolean): boolean {
  if (readAsLedger) return true
  const stock = (x: unknown) => / (inventor(y|ies)|stock) /.test(words(x))
  if (lines.some((l) => kindOfType(l.type) === 'balance' && !stock(l.type))) return true
  return !lines.some((l) => kindOfType(l.type)) && lines.filter((l) => heldName(l.name) && !stock(l.name)).length > 1
}
/** Whether a file's amounts are signed, debits above zero and credits below, as a whole ledger's are. */
export const signedAmounts = (lines: AccountLine[]) => lines.some((l) => Number(l.amount) < 0)

/**
 * What an account is in the year's figures; null: not known, so it waits for a person and is not counted as a cost.
 * file: whether it stands in a whole ledger (wholeLedger), and whether that ledger's amounts are signed (signedAmounts).
 */
export function accountKind(l: AccountLine, file: { whole: boolean; signed: boolean }): AccountKind | null {
  const byType = kindOfType(l.type)
  if (byType) return byType
  if (!file.whole) return income(l.type, l.name) ? 'income' : 'cost'
  // Income is a credit: a debit with "revenue" in its name (revenue stamps bought) is something else.
  return soldName(l.name) && (!file.signed || Number(l.amount) < 0) ? 'income' : null
}

/**
 * Why an account is not offered as a cost on the Plant map (Pools); null when it may be one. By the file's type, by a
 * plain name, or, in a signed ledger with no type, by its side: income and debts are credits, a cost is a debit.
 */
export function notOffered(l: AccountLine, file: { whole: boolean; signed: boolean }): string | null {
  const byType = kindOfType(l.type)
  if (byType === 'income' || byType === 'balance') return `its type in the file is ${String(l.type).trim()}: not a cost of making`
  if (byType === 'cost' || !file.whole) return null
  if (soldName(l.name) || heldName(l.name) || OWNED.test(words(l.name))) return 'income or a balance-sheet account: not a cost of making'
  if (file.signed && Number(l.amount) < 0) return 'its balance is a credit, as income and debts have, and a cost is a debit'
  return null
}

/** Whether the file's own type says an account is not a cost, so it can only be placed outside the plant's cost. */
export const typedNotCost = (type: unknown) => { const k = kindOfType(type); return k === 'income' || k === 'balance' }
/** Whether an account is no cost of the year by its type, or by a plain name when it has none ("Accumulated depreciation"). */
export const notACost = (type: unknown, name: string) => typedNotCost(type) || (kindOfType(type) == null && heldName(name))
