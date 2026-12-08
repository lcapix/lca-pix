// The starting chart of accounts (V2 Phase 2c), first written for a plating shop; since doc 14 R0 (fault 8) its
// names are a general plant's, so a furniture plant is not handed "plating and finishing sales". A plant
// edits it: renames, adds and deactivates accounts, or maps its own chart onto
// it (Phase 2d). Nothing here is invented as data; each account says where it
// comes from:
//
//  - Reporting line: the US GAAP Financial Reporting Taxonomy element the
//    account rolls up into, so a balance sheet and a profit and loss built
//    from it (Phase 2f) use the standard's lines. Each element and its label
//    were read from SEC's XBRL frames API (data.sec.gov/api/xbrl/frames) on
//    2026-10-23, where filers use it.
//  - Cost of goods sold: the line of IRS Form 1125-A (Rev. November 2024) a
//    production cost feeds: 2 purchases, 3 cost of labor, 5 other costs. The
//    accountant files the form; the books keep the split it needs.
//  - The plating-specific accounts follow the documents a plating shop
//    receives (DISCOVERY.md): the electricity bill's three parts (energy,
//    demand, fees) as ITAC records them for WV0661, a real plating plant
//    (62%, 27% and 11% of its electricity cost); natural gas; water and sewer;
//    hazardous-waste pickup, where electroplating wastewater treatment sludge
//    is EPA hazardous waste F006 (40 CFR 261.31); wastewater permits and lab
//    tests.
//
// The numbering (1 assets, 2 liabilities, 3 equity, 4 income, 5 cost of
// goods, 6 operating expenses, 7 other, 8 tax) is the common convention, not
// a standard; a plant's own numbers replace it through the mapping.

export type AccountType = 'asset' | 'liability' | 'equity' | 'income' | 'expense'

/**
 * What a cost is, for the coverage panel (Phase 10b). A plant's own accounts
 * stay uncategorised until someone picks one. The two transfers, 5050 and
 * 5900, never get one: they move cost onto jobs and are not a cost themselves.
 */
export const COST_CATEGORIES = [
  ['materials', 'Materials'],
  ['outside_processing', 'Outside processing'],
  ['freight', 'Freight'],
  ['production_labour', 'Production labour'],
  ['indirect_labour', 'Indirect labour'],
  ['electricity', 'Electricity'],
  ['fuels', 'Fuels'],
  ['water_and_sewer', 'Water and sewer'],
  ['waste', 'Waste'],
  ['permits_and_lab_tests', 'Permits and lab tests'],
  ['maintenance', 'Maintenance'],
  ['depreciation', 'Depreciation'],
  ['rent_and_property', 'Rent and property'],
  ['insurance', 'Insurance'],
  ['professional_fees', 'Professional fees'],
  ['office_and_other', 'Office and other'],
  ['bank_charges', 'Bank charges'],
  ['bad_debts', 'Bad debts'],
  ['interest', 'Interest'],
  ['other', 'Other'],
  ['income_tax', 'Income tax'],
] as const

export type CostCategory = (typeof COST_CATEGORIES)[number][0]

export const COST_CATEGORY_IDS = COST_CATEGORIES.map(([id]) => id) as [CostCategory, ...CostCategory[]]

/** Starting-chart numbers that carry no category, because they are not a cost. */
export const UNCATEGORISED_TRANSFERS = ['5050', '5900'] as const

const CATEGORY_BY_NUMBER: Readonly<Record<string, CostCategory>> = {
  '5000': 'materials',
  '5010': 'materials',
  '5100': 'production_labour',
  '5200': 'electricity',
  '5210': 'electricity',
  '5220': 'electricity',
  '5300': 'fuels',
  '5400': 'water_and_sewer',
  '5500': 'waste',
  '5600': 'permits_and_lab_tests',
  '5700': 'maintenance',
  '5800': 'depreciation',
  '6000': 'indirect_labour',
  '6100': 'rent_and_property',
  '6200': 'insurance',
  '6300': 'professional_fees',
  '6400': 'office_and_other',
  '6500': 'depreciation',
  '6600': 'bank_charges',
  '6700': 'bad_debts',
  '7000': 'interest',
  '7100': 'other',
  '7150': 'other',
  '8000': 'income_tax',
}

export interface StartingAccount {
  number: string
  name: string
  type: AccountType
  /** Contra accounts (accumulated depreciation) keep the other side. */
  normal: 'debit' | 'credit'
  /** US GAAP taxonomy element (us-gaap namespace). */
  gaap: string
  /** IRS Form 1125-A line, for cost of goods sold accounts. */
  form1125a?: 2 | 3 | 5
  /** Phase 10b. Absent on the transfers and on accounts that are not a cost. */
  category?: CostCategory
  /** ASC 230 class for the cash-flow statement (Phase 9c). */
  cashFlow?: CashFlowClass
}

export type CashFlowClass =
  | 'cash'
  | 'operating'
  | 'operating_working_capital'
  | 'non_cash_expense'
  | 'gain_or_loss'
  | 'investing'
  | 'financing'

const CASH_FLOW_BY_NUMBER: Readonly<Record<string, CashFlowClass>> = {
  '1000': 'cash',
  '1100': 'operating_working_capital',
  '1200': 'operating_working_capital',
  '1210': 'operating_working_capital',
  '1220': 'operating_working_capital',
  '1300': 'operating_working_capital',
  '1500': 'investing',
  '1510': 'investing',
  '2000': 'operating_working_capital',
  '2100': 'operating_working_capital',
  '2110': 'operating_working_capital',
  '2200': 'operating_working_capital',
  '2300': 'operating_working_capital',
  '2400': 'financing',
  '2500': 'financing',
  '3000': 'financing',
  '3100': 'financing',
  '5800': 'non_cash_expense',
  '6500': 'non_cash_expense',
  // A disposal's gain or loss is not operating cash: the indirect method takes it out, and the proceeds are investing.
  '7150': 'gain_or_loss',
}

const debit = (type: AccountType) => type === 'asset' || type === 'expense'

const a = (number: string, name: string, type: AccountType, gaap: string, form1125a?: 2 | 3 | 5, contra = false): StartingAccount => ({
  number,
  name,
  type,
  normal: debit(type) !== contra ? 'debit' : 'credit',
  gaap,
  ...(form1125a ? { form1125a } : {}),
  ...(CATEGORY_BY_NUMBER[number] ? { category: CATEGORY_BY_NUMBER[number] } : {}),
  ...((CASH_FLOW_BY_NUMBER[number] ?? (type === 'income' || type === 'expense' ? 'operating' : undefined))
    ? { cashFlow: CASH_FLOW_BY_NUMBER[number] ?? 'operating' }
    : {}),
})

export const STARTING_CHART: readonly StartingAccount[] = [
  a('1000', 'Cash at bank', 'asset', 'CashAndCashEquivalentsAtCarryingValue'),
  a('1100', 'Accounts receivable', 'asset', 'AccountsReceivableNetCurrent'),
  a('1200', 'Raw materials and supplies', 'asset', 'InventoryRawMaterials'),
  a('1210', 'Work in process', 'asset', 'InventoryWorkInProcess'),
  a('1220', 'Finished goods', 'asset', 'InventoryFinishedGoods'),
  a('1300', 'Prepaid expenses', 'asset', 'PrepaidExpenseCurrent'),
  a('1500', 'Plant and equipment', 'asset', 'PropertyPlantAndEquipmentGross'),
  a('1510', 'Accumulated depreciation', 'asset', 'AccumulatedDepreciationDepletionAndAmortizationPropertyPlantAndEquipment', undefined, true),

  a('2000', 'Accounts payable', 'liability', 'AccountsPayableCurrent'),
  a('2100', 'Accrued liabilities', 'liability', 'AccruedLiabilitiesCurrent'),
  // Stock received before its bill (Phase 3d): the receipt credits it, the bill's line debits it.
  a('2110', 'Goods received, not yet billed', 'liability', 'AccruedLiabilitiesCurrent'),
  a('2200', 'Wages and payroll taxes payable', 'liability', 'EmployeeRelatedLiabilitiesCurrent'),
  a('2300', 'Sales tax payable', 'liability', 'SalesAndExciseTaxPayableCurrent'),
  a('2400', 'Long-term debt, due within a year', 'liability', 'LongTermDebtCurrent'),
  a('2500', 'Long-term debt', 'liability', 'LongTermDebtNoncurrent'),

  a('3000', "Owners' equity", 'equity', 'StockholdersEquity'),
  a('3100', 'Retained earnings', 'equity', 'RetainedEarningsAccumulatedDeficit'),

  a('4000', 'Sales', 'income', 'RevenueFromContractWithCustomerExcludingAssessedTax'),

  a('5000', 'Materials and supplies used', 'expense', 'CostOfGoodsAndServicesSold', 2),
  // Scrap, counts and the reset of an average after stock below zero (Phase 3d). No line of its own
  // on Form 1125-A: a loss of stock reaches it through the year-end inventory (line 7) (inferred).
  a('5010', 'Inventory adjustments and scrap', 'expense', 'CostOfGoodsAndServicesSold'),
  // Job costing (Phase 3f): a closed job's work in process, delivered. No Form 1125-A line: work in
  // process is inventory, so it reaches the form through the year's inventory (inferred).
  a('5050', 'Jobs delivered (closed out of work in process)', 'expense', 'CostOfGoodsAndServicesSold'),
  a('5100', 'Production labor', 'expense', 'CostOfGoodsAndServicesSold', 3),
  a('5200', 'Electricity, energy', 'expense', 'CostOfGoodsAndServicesSold', 5),
  a('5210', 'Electricity, demand', 'expense', 'CostOfGoodsAndServicesSold', 5),
  a('5220', 'Electricity, fees', 'expense', 'CostOfGoodsAndServicesSold', 5),
  a('5300', 'Natural gas', 'expense', 'CostOfGoodsAndServicesSold', 5),
  a('5400', 'Water and sewer', 'expense', 'CostOfGoodsAndServicesSold', 5),
  a('5500', 'Hazardous waste disposal', 'expense', 'CostOfGoodsAndServicesSold', 5),
  a('5600', 'Environmental permits and lab tests', 'expense', 'CostOfGoodsAndServicesSold', 5),
  a('5700', 'Production maintenance and repairs', 'expense', 'CostOfGoodsAndServicesSold', 5),
  a('5800', 'Depreciation, production equipment', 'expense', 'CostOfGoodsAndServicesSold', 5),
  // Hours charged to jobs at activity rates (Phase 3f), against the centre's cost: a contra account,
  // so a centre keeps what it did not charge (unused capacity). No Form 1125-A line, as for 5050.
  a('5900', 'Production cost applied to jobs', 'expense', 'CostOfGoodsAndServicesSold', undefined, true),

  a('6000', 'Office wages', 'expense', 'SellingGeneralAndAdministrativeExpense'),
  a('6100', 'Rent', 'expense', 'SellingGeneralAndAdministrativeExpense'),
  a('6200', 'Insurance', 'expense', 'SellingGeneralAndAdministrativeExpense'),
  a('6300', 'Professional fees', 'expense', 'SellingGeneralAndAdministrativeExpense'),
  a('6400', 'Office and other expenses', 'expense', 'SellingGeneralAndAdministrativeExpense'),
  a('6500', 'Depreciation, other', 'expense', 'Depreciation'),
  // Fees a bank takes inside a payment or on its own (Phase 2e's statements).
  a('6600', 'Bank charges', 'expense', 'SellingGeneralAndAdministrativeExpense'),
  // A customer's invoice written off (a credit note to it; Phase 3f). "Accounts Receivable, Credit Loss
  // Expense (Reversal)", read from SEC's XBRL frames API on 2026-10-23 (1,998 filers in CY2024).
  a('6700', 'Bad debts written off', 'expense', 'ProvisionForDoubtfulAccounts'),

  a('7000', 'Interest expense', 'expense', 'InterestExpense'),
  a('7100', 'Other income and expense', 'expense', 'OtherNonoperatingIncomeExpense'),
  // The asset register's disposals (a gain is a credit here); reported on 7100's line.
  a('7150', 'Gain or loss on disposal of assets', 'expense', 'OtherNonoperatingIncomeExpense'),

  a('8000', 'Income tax', 'expense', 'IncomeTaxExpenseBenefit'),
]
