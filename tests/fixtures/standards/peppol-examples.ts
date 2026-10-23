// Peppol BIS Billing 3.0 examples (EN 16931), as the files give them:
// github.com/OpenPEPPOL/peppol-bis-invoice-3, rules/examples, read 2026-10-23
// (README.md). Received by the plant, an invoice is a bill and a credit note a
// credit memo. Amounts are the files' own; nothing here is made up.

export interface PeppolLine {
  id: string
  quantity: number
  unitCode: string
  lineExtensionAmount: string
  itemName: string
  taxPercent: string
}

export interface PeppolDocument {
  file: string
  kind: 'invoice' | 'credit_note'
  id: string
  issueDate: string
  dueDate: string | null
  currency: string
  supplier: string
  customer: string
  /** For a credit note, the invoice it corrects (BillingReference). */
  billingReference: string | null
  charges: Array<{ reason: string; amount: string }>
  allowances: Array<{ reason: string; amount: string }>
  taxAmount: string
  lineExtensionAmount: string
  taxExclusiveAmount: string
  taxInclusiveAmount: string
  payableAmount: string
  lines: PeppolLine[]
}

/** base-example.xml: invoice Snippet1, with a negative line, an insurance charge and 25% VAT. */
export const BASE_EXAMPLE: PeppolDocument = {
  file: 'base-example.xml',
  kind: 'invoice',
  id: 'Snippet1',
  issueDate: '2017-11-13',
  dueDate: '2017-12-01',
  currency: 'EUR',
  supplier: 'SupplierTradingName Ltd.',
  customer: 'BuyerTradingName AS',
  billingReference: null,
  charges: [{ reason: 'Insurance', amount: '25' }],
  allowances: [],
  taxAmount: '331.25',
  lineExtensionAmount: '1300',
  taxExclusiveAmount: '1325',
  taxInclusiveAmount: '1656.25',
  payableAmount: '1656.25',
  lines: [
    { id: '1', quantity: 7, unitCode: 'DAY', lineExtensionAmount: '2800', itemName: 'item name', taxPercent: '25.0' },
    { id: '2', quantity: -3, unitCode: 'DAY', lineExtensionAmount: '-1500', itemName: 'item name 2', taxPercent: '25.0' },
  ],
}

/** base-creditnote-correction.xml: credit note Snippet1, crediting the invoice above in full. */
export const BASE_CREDIT_NOTE: PeppolDocument = {
  ...BASE_EXAMPLE,
  file: 'base-creditnote-correction.xml',
  kind: 'credit_note',
  dueDate: null,
  billingReference: 'Snippet1',
}

/** Vat-category-S.xml: another invoice numbered Snippet1 from the same supplier, two VAT rates. */
export const VAT_CATEGORY_S: PeppolDocument = {
  file: 'Vat-category-S.xml',
  kind: 'invoice',
  id: 'Snippet1',
  issueDate: '2017-11-13',
  dueDate: '2017-12-01',
  currency: 'EUR',
  supplier: 'SupplierTradingName Ltd.',
  customer: 'BuyerTradingName AS',
  billingReference: null,
  charges: [{ reason: 'Cleaning', amount: '200' }],
  allowances: [{ reason: 'Discount', amount: '100' }],
  taxAmount: '1550.00',
  lineExtensionAmount: '6900',
  taxExclusiveAmount: '7000',
  taxInclusiveAmount: '8550',
  payableAmount: '8550',
  lines: [
    { id: '1', quantity: 10, unitCode: 'C62', lineExtensionAmount: '4000.00', itemName: 'item name', taxPercent: '25.0' },
    { id: '2', quantity: 10, unitCode: 'C62', lineExtensionAmount: '2000.00', itemName: 'item name', taxPercent: '15.0' },
    { id: '3', quantity: 10, unitCode: 'C62', lineExtensionAmount: '900.00', itemName: 'item name', taxPercent: '25.0' },
  ],
}

/**
 * The bill lines a Peppol document becomes in these books: each invoice line,
 * each charge (positive) and allowance (negative), and the tax as one line,
 * each on the account the person picks (`accounts`). Their sum is the
 * document's PayableAmount, which a test checks.
 */
export function billLines(doc: PeppolDocument, accounts: { goods: number; charges: number; tax: number }) {
  return [
    ...doc.lines.map((l) => ({ account_id: accounts.goods, amount: l.lineExtensionAmount, description: `${l.itemName} (line ${l.id})`, quantity: l.quantity, unit: l.unitCode })),
    ...doc.charges.map((c) => ({ account_id: accounts.charges, amount: c.amount, description: c.reason })),
    ...doc.allowances.map((a) => ({ account_id: accounts.charges, amount: `-${a.amount}`, description: a.reason })),
    { account_id: accounts.tax, amount: doc.taxAmount, description: 'VAT' },
  ]
}

/**
 * Peppol BIS Ordering 3.0, Order use case 1 (UC1_Order.xml, OpenPEPPOL
 * poacc-upgrade-3, rules/examples/Order use cases; read 2026-10-23, kept in
 * peppol-order-uc1.xml): order 1 of 2013-07-01 from City Hospital to The
 * Supplier AB, three numbered articles, 115 EUR before 28.75 of tax.
 */
export const ORDER_UC1 = {
  file: 'peppol-order-uc1.xml',
  id: '1',
  issueDate: '2013-07-01',
  currency: 'EUR',
  buyer: 'City Hospital',
  seller: 'The Supplier AB',
  lines: [
    { id: '1', quantity: 10, unitCode: 'NAR', amount: '40', itemName: 'Brown sauce' },
    { id: '2', quantity: 5, unitCode: 'NAR', amount: '30', itemName: 'White sauce' },
    { id: '3', quantity: 15, unitCode: 'NAR', amount: '45', itemName: 'Pepper sauce' },
  ],
  lineExtensionAmount: '115',
  taxAmount: '28.75',
  payableAmount: '143.75',
} as const
