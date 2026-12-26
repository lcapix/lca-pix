/** What stands between a text file's columns: tabs, semicolons or commas, whatever the names hold. All made up for the test. */
import { expect, it } from 'vitest'
import { separatorOf, toTable } from '@/lib/intake/table'

const rows = (text: string) => { const t = toTable(Buffer.from(text), 'list.tsv'); return [t.headers, ...t.rows.map((r) => t.headers.map((h) => r.cells[h]))] }
const list = (by: string) => ['Name', 'Part', 'Qty'].join(by) + '\n' + [['Screw, M3, 10 mm, steel, black', 'A-1', '4'], ['Nut, M3, steel, zinc', 'A-2', '4'], ['Lens', 'A-3', '1']].map((r) => r.join(by)).join('\n') + '\n'
const read = [['Name', 'Part', 'Qty'], ['Screw, M3, 10 mm, steel, black', 'A-1', '4'], ['Nut, M3, steel, zinc', 'A-2', '4'], ['Lens', 'A-3', '1']]

it('a list set apart by tabs or semicolons is read by them, however many commas its names hold', () => {
  expect(rows(list('\t'))).toEqual(read)
  expect(rows(list(';'))).toEqual(read)
  // A title with commas of its own above the headings.
  expect(rows(`Headset, release 2, mechanical, all parts, 2019\n\n${list('\t')}`).slice(1)).toEqual(read.slice(1))
})

it('a list set apart by commas stays so, with tabs, semicolons and breaks inside its cells', () => {
  expect(rows('Name,Part,Qty\n"Lens, left; right; both; spare",A-1,1\n"Pad\n(soft)",A-2,2\nRing;a;b;c;d,A-3,1\n')).toEqual([['Name', 'Part', 'Qty'], ['Lens, left; right; both; spare', 'A-1', '1'], ['Pad\n(soft)', 'A-2', '2'], ['Ring;a;b;c;d', 'A-3', '1']])
  // Where nothing is plain, the library's own guess stands.
  for (const text of ['a,b\nc;d\ne\tf\n', 'one line, of words\n', 'sep=;\na;b\nc;d\ne;f\n', '']) expect(separatorOf(text)).toBeUndefined()
})
