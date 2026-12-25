/**
 * Reads every file in a folder the way a supplier's answer is read and writes what is offered and asked to a file, to
 * set beside the figures read by eye. It runs only when SUPPLIER_FILES names a folder: the real files are not in the
 * repository (docs/testing/v2-sprint/T5.md names each one's source, licence and sha256).
 *   SUPPLIER_FILES=<folder> SUPPLIER_OUT=<file> npx vitest run tests/lib/suppliers/real-files.test.ts
 */
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { readSupplierFile } from '@/lib/suppliers/figures'

const dir = process.env.SUPPLIER_FILES
it.runIf(!!dir)('reads each file in the folder', async () => {
  const out: string[] = []
  for (const f of readdirSync(dir!).sort()) {
    const b = readFileSync(join(dir!, f))
    out.push(`=== ${f}\nsha256 ${createHash('sha256').update(b).digest('hex')}\n${JSON.stringify(await readSupplierFile(b, f), null, 1)}`)
  }
  expect(out.length).toBeGreaterThan(0)
  if (process.env.SUPPLIER_OUT) writeFileSync(process.env.SUPPLIER_OUT, out.join('\n\n') + '\n')
}, 120_000)
