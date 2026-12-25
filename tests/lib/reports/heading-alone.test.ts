/**
 * A heading goes to the next page with what it heads. Found by eye on the demo plant's EPD draft: the longer sentence about
 * simulated files left "Before it could be a declaration" alone at the foot of page 3, with its words on page 4.
 * The page is filled line by line, so the heading is tried at every height at which a page can end.
 */
import { describe, expect, it } from 'vitest'
import { documentPdf, type Block } from '@/lib/reports/document'
import { extractPdfText } from './pdf-text'

const WORDS = 'What follows the heading, in words that take more than the one line, so that a page can end between the heading and them if nothing holds the two together on it.'
const after: Array<[string, Block]> = [
  ['a paragraph', { kind: 'p', text: WORDS }],
  ['a table', { kind: 'table', head: ['Follows'], widths: [500], rows: [[WORDS]] }],
  ['named rows', { kind: 'kv', rows: [['Follows', WORDS]] }],
]

describe('a heading is never alone at the foot of a page', () => {
  it.each(after)('before %s', async (_, block) => {
    const alone: number[] = []
    for (let lines = 34; lines <= 54; lines++) {
      const pdf = await documentPdf({ title: 'T', eyebrow: 'E', lede: 'L', company: 'C', footer: 'F', mark: null, blocks: [
        ...Array.from({ length: lines }, (): Block => ({ kind: 'p', text: 'One line.' })), { kind: 'h', text: 'The heading' }, block] })
      const pages = await extractPdfText(pdf)
      if (pages.findIndex((p) => p.includes('The heading')) !== pages.findIndex((p) => p.includes('What follows'))) alone.push(lines)
    }
    expect(alone).toEqual([])
  })
})
