/**
 * Phase 11.2. Each kind is a published file, except the scan: an empty PDF
 * page with no text operators, built only to prove a PDF without a text
 * layer is held for typing. It is not a plant document.
 */
import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { recognise } from '@/lib/books/recognise'

// Factur-X samples and the SDS stay outside the repository (their licences are
// not confirmed); those checks run where the corpus is checked out.
const corpus = path.resolve(process.cwd(), '../corpus')
const hasCorpus = existsSync(path.join(corpus, 'factur-x'))
const standards = path.join(process.cwd(), 'tests/fixtures/standards')
const read = (file: string) => readFileSync(file)

const EMPTY_PAGE = Buffer.from(
  'JVBERi0xLjQKMSAwIG9iago8PCAvVHlwZSAvQ2F0YWxvZyAvUGFnZXMgMiAwIFIgPj4KZW5kb2JqCjIgMCBvYmoKPDwgL1R5cGUgL1BhZ2VzIC9Db3VudCAxIC9LaWRzIFszIDAgUl0gPj4KZW5kb2JqCjMgMCBvYmoKPDwgL1R5cGUgL1BhZ2UgL1BhcmVudCAyIDAgUiAvTWVkaWFCb3ggWzAgMCAyMDAgMjAwXSA+PgplbmRvYmoKeHJlZgowIDQKMDAwMDAwMDAwMCA2NTUzNSBmIAowMDAwMDAwMDA5IDAwMDAwIG4gCjAwMDAwMDAwNTggMDAwMDAgbiAKMDAwMDAwMDExNSAwMDAwMCBuIAp0cmFpbGVyCjw8IC9TaXplIDQgL1Jvb3QgMSAwIFIgPj4Kc3RhcnR4cmVmCjE4NgolJUVPRgo=',
  'base64',
)

describe('recognise a published file from its bytes', () => {
  it('Green Button, OFX, UBL and Peppol', async () => {
    expect((await recognise(read(path.join(standards, 'green-button-usage-summary-example.xml')))).kind).toBe('green_button')
    expect((await recognise(read(path.join(standards, 'ofx-2.0.1-stmtrs-example.xml')))).kind).toBe('ofx')
    expect((await recognise(read(path.join(standards, 'ubl/UBL-Invoice-2.1-Example.xml')))).kind).toBe('ubl_invoice')
    expect((await recognise(read(path.join(standards, 'ubl/UBL-CreditNote-2.1-Example.xml')))).kind).toBe('ubl_credit_note')
    for (const name of readdirSync(path.join(standards, 'peppol')).filter((n) => n.endsWith('.xml'))) {
      const kind = (await recognise(read(path.join(standards, 'peppol', name)))).kind
      expect(kind, name).toMatch(/^peppol_/)
      expect(kind, name).toBe(name.includes('creditnote') ? 'peppol_credit_note' : 'peppol_invoice')
    }
  })

  it.skipIf(!hasCorpus)('Factur-X and ZUGFeRD carry the embedded invoice; a text PDF does not', async () => {
    for (const name of ['Facture_F20180027.pdf', 'attributeBasedXMP_zugferd_2p0_EN16931_Einfach.pdf', 'zugferd_2p1_EXTENDED_PDFA-3A.pdf', 'zugferd_invoice.pdf']) {
      expect((await recognise(read(path.join(corpus, 'factur-x', name)))).kind, name).toBe('factur_x')
    }
    expect((await recognise(read(path.join(corpus, 'sds/benjamin_moore_V430_epoxy_sds.pdf')))).kind).toBe('pdf_text')
  })

  it('an empty page is a scan', async () => {
    expect((await recognise(EMPTY_PAGE)).kind).toBe('scan')
  })

  it('a CSV still needs its column map; plain text stays text', async () => {
    const csv = await recognise(Buffer.from('field_name,field_name\r\naaa,bbb\r\n'))
    expect(csv).toMatchObject({ kind: 'csv', needsColumnMap: true })
    expect((await recognise(Buffer.from('Kiln log\nfiring at 1200 C\n'))).kind).toBe('text')
    expect((await recognise(Buffer.from([0x00, 0x01, 0x02]))).kind).toBe('other')
  })
})
