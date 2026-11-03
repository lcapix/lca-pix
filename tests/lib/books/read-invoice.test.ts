/**
 * Phase 11.4. Each reader is checked on a published file. A planted fault
 * is a change to that file in memory, not a new document.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { BooksError } from '@/lib/ledger/books'
import { chooseVendor, embeddedInvoiceXml, readFactur, readGreenButton, readUbl } from '@/lib/books/read-invoice'

// Factur-X samples and the SDS stay outside the repository (their licences are
// not confirmed); those checks run where the corpus is checked out.
const corpus = path.resolve(process.cwd(), '../corpus')
const hasCorpus = existsSync(path.join(corpus, 'factur-x'))
const standards = path.join(process.cwd(), 'tests/fixtures/standards')
const read = (file: string) => readFileSync(file)

describe('UBL and Peppol', () => {
  it('reads every Peppol example and both UBL 2.1 examples, and the totals tie', () => {
    const files = [
      ...readdirSync(path.join(standards, 'peppol')).filter((n) => n.endsWith('.xml')).map((n) => path.join(standards, 'peppol', n)),
      path.join(standards, 'ubl/UBL-Invoice-2.1-Example.xml'),
      path.join(standards, 'ubl/UBL-CreditNote-2.1-Example.xml'),
    ]
    for (const file of files) {
      const xml = read(file).toString('utf8')
      const got = readUbl(xml)
      const held = [`These books do not hold ${got.currency}.`]
      expect(got.checks, file).toEqual(['USD', 'EUR', 'CAD', 'GBP', 'AUD'].includes(got.currency) ? [] : held)
      expect(got.number.length, file).toBeGreaterThan(0)
      expect(got.lines.length, file).toBeGreaterThan(0)
      expect(got.reader, file).toBe(file.includes('peppol') ? 'peppol-bis-billing-3.0' : 'ubl-2.1')
    }
    const base = readUbl(read(path.join(standards, 'peppol/base-example.xml')).toString('utf8'))
    expect(base).toMatchObject({
      becomes: 'bill',
      supplier_name: 'SupplierTradingName Ltd.',
      number: 'Snippet1',
      issue_date: '2017-11-13',
      due_date: '2017-12-01',
      currency: 'EUR',
      payable: '1656.25',
    })
    const note = readUbl(read(path.join(standards, 'peppol/base-creditnote-correction.xml')).toString('utf8'))
    expect(note.becomes).toBe('credit_memo')
  })

  it('a line that does not add to the total is a failed check', () => {
    const xml = read(path.join(standards, 'peppol/base-example.xml')).toString('utf8').replace(
      /(<cbc:PayableAmount[^>]*>)1656\.25(<\/cbc:PayableAmount>)/,
      '$11.00$2',
    )
    const got = readUbl(xml)
    expect(got.checks[0]).toMatch(/not the document's total 1.00/)
  })

  it('a credit note asked for as an invoice is refused', () => {
    const xml = read(path.join(standards, 'peppol/base-creditnote-correction.xml')).toString('utf8')
    expect(() => readUbl(xml, { as: 'invoice' })).toThrow(BooksError)
    expect(() => readUbl(xml, { as: 'invoice' })).toThrow(/credit note, not an invoice/)
  })

  it('a currency the books do not hold is a failed check', () => {
    const xml = read(path.join(standards, 'peppol/base-example.xml')).toString('utf8').replace(/EUR/g, 'JPY')
    expect(readUbl(xml).checks).toContain('These books do not hold JPY.')
  })

  it('matches a vendor by tax id, then by name, and offers a new one otherwise', () => {
    const suppliers = [
      { vendor_id: 1, vendor_name: 'Other', tax_id: 'GB1232434' },
      { vendor_id: 2, vendor_name: 'SupplierTradingName Ltd.', tax_id: null },
    ]
    expect(chooseVendor(suppliers, { name: 'Someone Else', tax_id: 'gb1232434' })).toEqual({ vendor_id: 1, offered_vendor: null })
    expect(chooseVendor(suppliers, { name: 'SupplierTradingName Ltd.', tax_id: null })).toEqual({ vendor_id: 2, offered_vendor: null })
    expect(chooseVendor(suppliers, { name: 'New Mill Ltd.', tax_id: null })).toEqual({ vendor_id: null, offered_vendor: 'New Mill Ltd.' })
  })
})

describe.skipIf(!hasCorpus)('Factur-X and ZUGFeRD', () => {
  it('reads the invoice embedded in each published PDF, and the lines tie to the grand total', () => {
    const files = readdirSync(path.join(corpus, 'factur-x')).filter((n) => n.endsWith('.pdf'))
    expect(files.length).toBeGreaterThan(0)
    for (const name of files) {
      const xml = embeddedInvoiceXml(read(path.join(corpus, 'factur-x', name)))
      const got = readFactur(xml)
      expect(got.checks, name).toEqual([])
      expect(got.number.length, name).toBeGreaterThan(0)
      expect(got.payable, name).toMatch(/^\d+\.\d{2}$/)
    }
    const facture = readFactur(embeddedInvoiceXml(read(path.join(corpus, 'factur-x/Facture_F20180027.pdf'))))
    expect(facture).toMatchObject({ supplier_name: 'LE FOURNISSEUR', number: 'F20180027', issue_date: '2018-12-31', payable: '100.00', currency: 'EUR' })
  })
})

describe('Green Button on the draft path', () => {
  it('uses the existing parser on the Alliance example', () => {
    const xml = read(path.join(standards, 'green-button-usage-summary-example.xml')).toString('utf8')
    expect(readGreenButton(xml)).toMatchObject({
      becomes: 'utility_bill',
      reader: 'green-button',
      currency: 'USD',
      payable: '68.27',
      issue_date: '2024-12-10',
      checks: [],
    })
    expect(readGreenButton(xml).lines.map((l) => l.amount)).toEqual(['56.52', '4.82', '1.88', '5.05'])
  })
})

