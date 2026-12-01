/**
 * Pulled SAP documents into Records (ID-6). Each pulled entity is dropped as its file, as an extract would be; one whose
 * bytes the company already keeps (SAP sent exactly what it sent last time) is not read again, and the answer says so,
 * entity by entity. A changed entity comes in as a new file, and the SAP build takes a later file's records over an
 * earlier one's by SAP's keys. Any other refusal still stops the whole pull, so nothing is half kept.
 */
import type { Pulled } from '@/lib/connectors/sap/pull'
import type { ApiRequest, ApiResponse } from './api'

export interface FiledPull { entity: string; records: number; pages: number; since: string | null; from: string | null; empties: Record<string, number>; state: 'new' | 'unchanged'; file: unknown }

export async function filePulled(serve: (req: ApiRequest) => Promise<ApiResponse>, pulled: Pulled[], refused: (r: ApiResponse) => never): Promise<FiledPull[]> {
  const out: FiledPull[] = []
  for (const p of pulled) {
    const r = await serve({ method: 'POST', path: ['files'], file: { buf: Buffer.from(JSON.stringify(p.document)), name: p.fileName, skipIfKept: true } })
    if (r.status !== 200) refused(r)
    const j = r.json as { file: unknown; unchanged?: boolean }
    out.push({ entity: p.entity, records: p.records, pages: p.pages, since: p.since, from: p.from, empties: p.empties, state: j.unchanged ? 'unchanged' : 'new', file: j.file })
  }
  return out
}

/** What the pull did, in words for the Records screen. */
export function pulledSaid(filed: FiledPull[]): string {
  const fresh = filed.filter((f) => f.state === 'new'), same = filed.filter((f) => f.state === 'unchanged')
  const records = filed.reduce((n, f) => n + f.records, 0)
  const parts = [`${filed.length} SAP ${filed.length === 1 ? 'entity' : 'entities'} pulled, ${records.toLocaleString('en-US')} records`]
  if (fresh.length) parts.push(`${fresh.length} new or changed, read: ${fresh.map((f) => f.entity).join(', ')}`)
  if (same.length) parts.push(`${same.length} unchanged since the last pull, not read again: ${same.map((f) => f.entity).join(', ')}`)
  return parts.join('; ')
}
