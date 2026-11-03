// Readers for a bill that arrives as a file (V2 Phase 11.4). UBL 2.1 and
// Peppol BIS Billing 3.0, Factur-X / ZUGFeRD from the XML inside the PDF,
// and Green Button through the parser the books already have. A draft is
// held. A total that does not tie, a credit note asked for as an invoice,
// or a currency these books do not take is a failed check, not a guess.

import { inflateSync } from 'node:zlib'
import { money, sum, toDb } from '@/lib/exact-money'
import { BooksError } from '@/lib/ledger/books'
import { BOOK_CURRENCIES, parseUsageSummary } from '@/lib/ledger/utility-bills'
import type { DraftLineInput } from './drafts'

export interface InvoiceRead {
  becomes: 'bill' | 'credit_memo' | 'utility_bill'
  reader: string
  supplier_name: string | null
  supplier_tax_id: string | null
  /** Set when a vendor in these books matches the tax id, then the name. */
  vendor_id: number | null
  /** The supplier's name when no vendor matches, so someone can add them. */
  offered_vendor: string | null
  number: string
  issue_date: string
  due_date: string | null
  currency: string
  payable: string
  lines: DraftLineInput[]
  checks: string[]
  /** A utility bill's service period, when the file states one. */
  service_start?: string | null
  service_end?: string | null
}

const tag = (name: string) => `<(?:[\\w.-]+:)?${name}(?=[\\s>/])([^>]*)>`
const close = (name: string) => `</(?:[\\w.-]+:)?${name}>`

function parts(xml: string, name: string): Array<{ attrs: string; inner: string }> {
  return [...xml.matchAll(new RegExp(`${tag(name)}([\\s\\S]*?)${close(name)}`, 'g'))].map((m) => ({ attrs: m[1], inner: m[2] }))
}
function block(xml: string | null, name: string): string | null {
  if (!xml) return null
  return parts(xml, name)[0]?.inner ?? null
}
function blocks(xml: string, name: string): string[] {
  return parts(xml, name).map((p) => p.inner)
}
function text(xml: string | null, name: string): string | null {
  if (!xml) return null
  const found = parts(xml, name)[0]
  if (!found) return null
  const value = found.inner.replace(/<[\s\S]*$/, '').trim()
  return value || null
}
function attr(attrs: string, key: string): string | null {
  return new RegExp(`${key}\\s*=\\s*"([^"]*)"`).exec(attrs)?.[1] ?? null
}
function without(xml: string, name: string): string {
  return xml.replace(new RegExp(`${tag(name)}[\\s\\S]*?${close(name)}`, 'g'), '')
}
function amountOf(raw: string | null): string | null {
  if (!raw) return null
  const n = money(raw.trim())
  return n ? toDb(n, 2) : null
}

function currencyCheck(code: string, checks: string[]) {
  if (!BOOK_CURRENCIES.has(code)) checks.push(`These books do not hold ${code}.`)
}

function tie(lines: DraftLineInput[], payable: string, checks: string[]) {
  const got = sum(lines.map((l) => l.amount ?? '0')) ?? money(0)!
  const want = money(payable)
  if (!want || !got.equals(want)) checks.push(`The lines come to ${toDb(got, 2)}, not the document's total ${payable}.`)
}

/** UBL 2.1 invoice or credit note, including Peppol BIS Billing 3.0. */
export function readUbl(xml: string, opts?: { as?: 'invoice' | 'credit_note' }): InvoiceRead {
  const credit = /<(?:[\w.-]+:)?CreditNote[\s>]/.test(xml)
  if (opts?.as === 'invoice' && credit) throw new BooksError('This file is a credit note, not an invoice.')
  if (opts?.as === 'credit_note' && !credit) throw new BooksError('This file is an invoice, not a credit note.')
  const head = xml.split(/<(?:[\w.-]+:)?AccountingSupplierParty[\s>]/)[0]
  const supplier = block(xml, 'AccountingSupplierParty')
  const name = text(block(supplier, 'PartyName'), 'Name') ?? text(block(supplier, 'PartyLegalEntity'), 'RegistrationName')
  const taxId = text(supplier, 'CompanyID')
  const number = text(head, 'ID')
  const issue = text(head, 'IssueDate')
  const currency = text(head, 'DocumentCurrencyCode')
  if (!number || !issue || !currency) throw new BooksError('The invoice is missing its number, its date or its currency.')
  const checks: string[] = []
  currencyCheck(currency, checks)
  const lineName = credit ? 'CreditNoteLine' : 'InvoiceLine'
  const qtyName = credit ? 'CreditedQuantity' : 'InvoicedQuantity'
  const lines: DraftLineInput[] = parts(xml, lineName).map((line) => {
    const qty = parts(line.inner, qtyName)[0]
    return {
      description: text(block(line.inner, 'Item'), 'Name') ?? text(line.inner, 'ID'),
      amount: amountOf(text(line.inner, 'LineExtensionAmount')),
      quantity: qty ? Number(qty.inner.trim()) : null,
      unit: qty ? attr(qty.attrs, 'unitCode') : null,
      source_text: text(line.inner, 'LineExtensionAmount'),
    }
  })
  const outsideLines = without(without(xml, 'InvoiceLine'), 'CreditNoteLine')
  for (const charge of blocks(outsideLines, 'AllowanceCharge')) {
    const amount = amountOf(text(charge, 'Amount'))
    const on = text(charge, 'ChargeIndicator') === 'true'
    lines.push({
      description: text(charge, 'AllowanceChargeReason') ?? (on ? 'Charge' : 'Allowance'),
      amount: amount && !on ? toDb(money(amount)!.neg(), 2) : amount,
      source_text: text(charge, 'Amount'),
    })
  }
  const tax = amountOf(text(block(outsideLines, 'TaxTotal'), 'TaxAmount'))
  if (tax && tax !== '0.00') lines.push({ description: 'Tax', amount: tax, source_text: tax })
  const totals = block(xml, 'LegalMonetaryTotal')
  const prepaid = amountOf(text(totals, 'PrepaidAmount'))
  if (prepaid && prepaid !== '0.00') lines.push({ description: 'Prepaid', amount: toDb(money(prepaid)!.neg(), 2), source_text: prepaid })
  const rounding = amountOf(text(totals, 'PayableRoundingAmount'))
  if (rounding && rounding !== '0.00') lines.push({ description: 'Rounding', amount: rounding, source_text: rounding })
  const payable = amountOf(text(totals, 'PayableAmount'))
  if (!payable) throw new BooksError('The invoice has no payable total.')
  tie(lines, payable, checks)
  const peppol = xml.includes('urn:fdc:peppol.eu:2017:poacc:billing:3.0')
  return {
    becomes: credit ? 'credit_memo' : 'bill',
    reader: peppol ? 'peppol-bis-billing-3.0' : 'ubl-2.1',
    supplier_name: name,
    supplier_tax_id: taxId,
    vendor_id: null,
    offered_vendor: name,
    number,
    issue_date: issue,
    due_date: text(head, 'DueDate'),
    currency,
    payable,
    lines,
    checks,
  }
}

/** The Factur-X or ZUGFeRD invoice embedded in a PDF, inflated from its stream. */
export function embeddedInvoiceXml(pdf: Buffer): string {
  let at = 0
  while (at < pdf.length) {
    const i = pdf.indexOf('stream', at)
    if (i < 0) break
    let start = i + 'stream'.length
    if (pdf[start] === 0x0d && pdf[start + 1] === 0x0a) start += 2
    else if (pdf[start] === 0x0a) start += 1
    const j = pdf.indexOf('endstream', start)
    if (j < 0) break
    const chunk = pdf.subarray(start, j).subarray(0, Math.max(0, j - start - (pdf[j - 1] === 0x0a ? (pdf[j - 2] === 0x0d ? 2 : 1) : 0)))
    let data: Buffer = Buffer.from(chunk)
    try {
      data = inflateSync(chunk)
    } catch {
      // stored uncompressed
    }
    const text = data.toString('utf8')
    if (text.includes('SupplyChainTradeTransaction') || text.includes('IncludedSupplyChainTradeLineItem')) return text
    at = j + 'endstream'.length
  }
  throw new BooksError('This PDF has no Factur-X invoice embedded in it.')
}

function ymd(raw: string | null): string | null {
  if (!raw) return null
  const digits = raw.replace(/\D/g, '')
  if (digits.length < 8) return null
  return `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)}`
}

/** Factur-X / ZUGFeRD (CII). A profile with no lines becomes one line, the total, for a person to split. */
export function readFactur(xml: string): InvoiceRead {
  const guide = text(block(xml, 'GuidelineSpecifiedDocumentContextParameter'), 'ID') ?? ''
  const bare = /minimum|basic.?wl/i.test(guide)
  const doc = block(xml, 'ExchangedDocument') ?? xml
  const number = text(doc, 'ID')
  const issue = ymd(text(block(doc, 'IssueDateTime') ?? doc, 'DateTimeString'))
  const type = text(doc, 'TypeCode')
  const credit = type === '381'
  const seller = block(xml, 'SellerTradeParty')
  const name = text(seller, 'Name')
  const taxId = text(block(seller, 'SpecifiedTaxRegistration'), 'ID')
  const settlement = without(xml, 'IncludedSupplyChainTradeLineItem')
  const currency = text(block(settlement, 'InvoiceCurrencyCode'), 'ID') ?? text(settlement, 'InvoiceCurrencyCode') ?? 'EUR'
  const checks: string[] = []
  currencyCheck(currency, checks)
  const grand = amountOf(text(settlement, 'GrandTotalAmount'))
  const payable = amountOf(text(settlement, 'DuePayableAmount')) ?? grand
  if (!number || !issue || !payable) throw new BooksError('The invoice is missing its number, its date or its total.')
  let lines: DraftLineInput[]
  if (bare || !blocks(xml, 'IncludedSupplyChainTradeLineItem').length) {
    lines = [{ description: 'Invoice total, to be split', amount: payable, source_text: payable }]
    checks.push('This profile has no lines. Split the total before approving.')
  } else {
    lines = blocks(xml, 'IncludedSupplyChainTradeLineItem').map((line) => ({
      description: text(block(line, 'SpecifiedTradeProduct'), 'Name'),
      amount: amountOf(text(line, 'LineTotalAmount')),
      quantity: Number(text(line, 'BilledQuantity') ?? '') || null,
      unit: attr(parts(line, 'BilledQuantity')[0]?.attrs ?? '', 'unitCode'),
      source_text: text(line, 'LineTotalAmount'),
    }))
    const charge = amountOf(text(settlement, 'ChargeTotalAmount'))
    const allowance = amountOf(text(settlement, 'AllowanceTotalAmount'))
    const tax = amountOf(text(settlement, 'TaxTotalAmount'))
    if (charge && charge !== '0.00') lines.push({ description: 'Charges', amount: charge, source_text: charge })
    if (allowance && allowance !== '0.00') lines.push({ description: 'Allowances', amount: toDb(money(allowance)!.neg(), 2), source_text: allowance })
    if (tax && tax !== '0.00') lines.push({ description: 'Tax', amount: tax, source_text: tax })
    if (grand) tie(lines, grand, checks)
  }
  return {
    becomes: credit ? 'credit_memo' : 'bill',
    reader: 'factur-x',
    supplier_name: name,
    supplier_tax_id: taxId,
    vendor_id: null,
    offered_vendor: name,
    number,
    issue_date: issue,
    due_date: null,
    currency,
    payable,
    lines,
    checks,
  }
}

/** Green Button UsageSummary, through the parser the books already use. */
export function readGreenButton(xml: string): InvoiceRead {
  const bill = parseUsageSummary(xml)
  return {
    becomes: 'utility_bill',
    reader: 'green-button',
    supplier_name: null,
    supplier_tax_id: null,
    vendor_id: null,
    offered_vendor: null,
    number: `${bill.service_start}/${bill.service_end}`,
    issue_date: bill.service_end,
    due_date: null,
    currency: bill.currency,
    payable: bill.total,
    lines: bill.lines.map((l) => ({
      description: l.note,
      amount: l.amount,
      // The consumption belongs to the energy line it priced, as the Green Button import has it.
      ...(l.charge_type === 'energy' && bill.consumption && bill.lines.filter((x) => x.charge_type === 'energy').length === 1
        ? { quantity: bill.consumption.value, unit: bill.consumption.unit }
        : {}),
      charge_type: l.charge_type,
      source_text: l.note,
    })),
    checks: [],
    service_start: bill.service_start,
    service_end: bill.service_end,
  }
}

/** The draft a recognised file reads as, or null when this kind is not one of these readers. */
export function draftFrom(kind: string, bytes: Buffer): InvoiceRead | null {
  if (kind === 'green_button') return readGreenButton(bytes.toString('utf8'))
  if (kind === 'peppol_invoice' || kind === 'peppol_credit_note' || kind === 'ubl_invoice' || kind === 'ubl_credit_note') return readUbl(bytes.toString('utf8'))
  if (kind === 'factur_x') return readFactur(embeddedInvoiceXml(bytes))
  return null
}

export function chooseVendor(
  vendors: Array<{ vendor_id: number; vendor_name: string; tax_id: string | null }>,
  supplier: { name: string | null; tax_id: string | null },
): { vendor_id: number | null; offered_vendor: string | null } {
  const tax = supplier.tax_id?.trim().toLowerCase()
  const byTax = tax ? vendors.find((v) => v.tax_id?.trim().toLowerCase() === tax) : undefined
  if (byTax) return { vendor_id: byTax.vendor_id, offered_vendor: null }
  const name = supplier.name?.trim().toLowerCase()
  const byName = name ? vendors.find((v) => v.vendor_name.trim().toLowerCase() === name) : undefined
  if (byName) return { vendor_id: byName.vendor_id, offered_vendor: null }
  return { vendor_id: null, offered_vendor: supplier.name }
}
