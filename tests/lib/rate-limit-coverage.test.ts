/**
 * Every route that takes an upload or builds a file for download has a limit
 * per person (SECURITY_PLAN.md S7, the part done before a partner's books): a
 * route that reads an upload calls RATE_LIMITS.uploads (or the study import's
 * own ingestPreview); one that sends a file (Content-Disposition) or sits
 * under /api/books/exports calls RATE_LIMITS.exports. An exemption names its
 * reason here.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = path.resolve(__dirname, '../..')
const EXEMPT: Record<string, string> = {
  'app/api/books/documents/[documentId]/file/route.ts': 'reads back a kept original as it arrived; nothing is built, and reviewing a month of paper opens many',
}

function routes(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) routes(full, out)
    else if (name === 'route.ts') out.push(full)
  }
  return out
}

const all = routes(path.join(ROOT, 'app', 'api')).map((f) => ({ file: path.relative(ROOT, f), text: readFileSync(f, 'utf8') }))

describe('limits on uploads and exports', () => {
  const uploads = all.filter((r) => /readUploadForm\(|\.formData\(\)/.test(r.text))
  const exports = all.filter((r) => /content-disposition/i.test(r.text) || r.file.startsWith('app/api/books/exports/'))

  // R6.1 (doc 15) parked the should-cost CSV export with the books routes no screen calls (branch v2-parked).
  // Doc 18 (2026-12-14) took V1's two upload routes (a case's documents, the study import's preview): four are left,
  // the kept originals, payroll, Green Button and the workspace's own files. And V1's run export: five exports left.
  it('finds the routes it guards', () => {
    expect(uploads.length).toBeGreaterThanOrEqual(4)
    expect(exports.length).toBeGreaterThanOrEqual(5)
  })

  it.each(uploads.map((r) => [r.file, r]))('%s limits its uploads', (_f, r) => {
    expect((r as any).text).toMatch(/enforceRateLimit\(\s*RATE_LIMITS\.(uploads|ingestPreview)\b/)
  })

  it.each(exports.filter((r) => !EXEMPT[r.file]).map((r) => [r.file, r]))('%s limits its exports', (_f, r) => {
    expect((r as any).text).toMatch(/enforceRateLimit\(\s*RATE_LIMITS\.exports\b/)
  })

  it('every exemption is a route that exists, with a reason', () => {
    for (const [file, why] of Object.entries(EXEMPT)) {
      expect(all.some((r) => r.file === file), file).toBe(true)
      expect(why.length).toBeGreaterThan(20)
    }
  })
})
