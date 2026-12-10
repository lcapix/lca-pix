/**
 * SAP's OData APIs, pulled read-only (plan 08 P3b): each entity of SAP_ENTITIES, paged, optionally only what changed
 * since a date, written as the same OData document a person could drop. One path in: a pulled document is a file the
 * intake states like any other, so nothing downstream knows whether it came by API or by hand.
 *
 * Where: SAP's v2 services sit at /sap/opu/odata/sap/<SERVICE>/<Entity> (on-premise gateway, S/4HANA Cloud, and the
 * API sandbox under https://sandbox.api.sap.com/s4hanacloud). A v4 service (the work-centre API) carries its group and
 * version in its path, so its path is given with the connection (SAP_PATH_WorkCenterHeader), never guessed.
 * Who: the company's own communication user (basic) or the sandbox's API key, from its secrets (the environment);
 * never typed in chat, never stored in the workspace.
 * Paging: $top/$skip pages, and a server's own next link (v2 __next, v4 @odata.nextLink) when it sends one.
 * Changed since: each entity's own change field, as SAP's Cloud SDK 2.1.0 declares it (checked 2026-11-18). An entity
 * with no usable change field (descriptions; orders, whose change stamp is a string) is pulled whole. Records SAP
 * deletes never show in a changed-since pull: a whole pull now and then is the way to drop them.
 * From a date: an entity that grows without end (production orders: a big company holds years of them) is pulled from a
 * date on its own date field (SAP_DATED); master data is always pulled whole, since its records point at each other.
 */
import { parseOData, SAP_ENTITIES } from './odata'

export class SapPullError extends Error {
  constructor(message: string, readonly status?: number) { super(message) }
}

export interface SapConnection {
  baseUrl: string
  auth: { kind: 'apiKey'; key: string } | { kind: 'basic'; user: string; password: string }
  /** On-premise: the client (sap-client). */
  client?: string
  /** An entity's path when SAP's v2 default does not hold (a v4 service always). */
  paths?: Record<string, string>
}

/** The connection from the company's secrets: SAP_BASE_URL with SAP_API_KEY, or SAP_USER and SAP_PASSWORD; SAP_CLIENT; SAP_PATH_<Entity>. */
export function sapConnectionFromEnv(env: Record<string, string | undefined> = process.env): SapConnection | null {
  const baseUrl = env.SAP_BASE_URL?.trim()
  if (!baseUrl) return null
  const auth = env.SAP_API_KEY ? { kind: 'apiKey' as const, key: env.SAP_API_KEY }
    : env.SAP_USER && env.SAP_PASSWORD ? { kind: 'basic' as const, user: env.SAP_USER, password: env.SAP_PASSWORD } : null
  if (!auth) return null
  const paths: Record<string, string> = {}
  for (const e of Object.keys(SAP_ENTITIES)) if (env[`SAP_PATH_${e}`]) paths[e] = env[`SAP_PATH_${e}`]!
  return { baseUrl: baseUrl.replace(/\/+$/, ''), auth, ...(env.SAP_CLIENT ? { client: env.SAP_CLIENT } : {}), paths }
}

/**
 * The SAP connection a company may use (doc 15 R6.9, gap 1). The deployment's settings hold one SAP connection, so
 * they name the one company it belongs to (SAP_ORG_ID): only that company sees SAP as connected and may pull. Any other
 * company gets none, so one company's SAP data never lands in another's. In production an unnamed connection belongs to
 * nobody (and the server log says so once); outside production it serves every company, as local demos need.
 * Each company storing its own connection, sealed, waits for a company that runs SAP.
 */
export function sapConnectionFor(orgId: number, env: Record<string, string | undefined> = process.env): SapConnection | null {
  const conn = sapConnectionFromEnv(env)
  if (!conn) return null
  const owner = env.SAP_ORG_ID?.trim()
  if (owner) return /^[1-9][0-9]*$/.test(owner) && Number(owner) === orgId ? conn : null
  if (env.NODE_ENV === 'production') {
    if (!warnedUnbound) {
      warnedUnbound = true
      console.warn('SAP_BASE_URL is set without SAP_ORG_ID: in production SAP counts as not connected for every company until SAP_ORG_ID names the one it belongs to.')
    }
    return null
  }
  return conn
}
let warnedUnbound = false

/** Each entity's change field and its OData type (SAP Cloud SDK 2.1.0). */
export const SAP_CHANGED: Record<string, { field: string; type: 'DateTime' | 'DateTimeOffset' }> = {
  A_Product: { field: 'LastChangeDateTime', type: 'DateTimeOffset' },
  A_ProductValuation: { field: 'PriceLastChangeDate', type: 'DateTime' },
  A_BillOfMaterial: { field: 'LastChangeDate', type: 'DateTime' },
  A_BillOfMaterialItem: { field: 'BOMItemLastChangeDate', type: 'DateTime' },
  ProductionRoutingHeader: { field: 'ChangedDateTime', type: 'DateTimeOffset' },
  ProductionRoutingMatlAssgmt: { field: 'ChangedDateTime', type: 'DateTimeOffset' },
  ProductionRoutingOperation: { field: 'ChangedDateTime', type: 'DateTimeOffset' },
  ProductionRoutingOpCompAlloc: { field: 'ChangedDateTime', type: 'DateTimeOffset' },
  WorkCenterHeader: { field: 'WorkCenterLastChangeDateTime', type: 'DateTimeOffset' },
}

/** Entities pulled from a date, by their own date field (SAP Cloud SDK 2.1.0: MfgOrderPlannedStartDate is Edm.DateTime). */
export const SAP_DATED: Record<string, { field: string; type: 'DateTime' | 'DateTimeOffset'; what: string }> = {
  A_ProductionOrder_2: { field: 'MfgOrderPlannedStartDate', type: 'DateTime', what: 'orders planned from' },
}

const V4 = new Set(['WorkCenterHeader'])

function entityPath(c: SapConnection, entity: string): string {
  if (c.paths?.[entity]) return c.paths[entity].startsWith('/') ? c.paths[entity] : `/${c.paths[entity]}`
  if (V4.has(entity)) throw new SapPullError(`${entity} is an OData v4 service: give its path (SAP_PATH_${entity}) as your system publishes it`)
  return `/sap/opu/odata/sap/${SAP_ENTITIES[entity].service}/${entity}`
}

function dateFilter(entity: string, f: { field: string; type: 'DateTime' | 'DateTimeOffset' }, day: string): string {
  const at = `${day}T00:00:00`
  if (V4.has(entity)) return `${f.field} ge ${at}Z`
  return f.type === 'DateTime' ? `${f.field} ge datetime'${at}'` : `${f.field} ge datetimeoffset'${at}Z'`
}

/** empties: fields SAP sent with no value at all (not JSON), read as no value, by field (parseOData). */
export interface Pulled { entity: string; service: string; fileName: string; document: unknown; records: number; pages: number; since: string | null; from: string | null; empties: Record<string, number> }

export async function pullEntity(c: SapConnection, entity: string, opts: { since?: string; from?: string; pageSize?: number; maxPages?: number; fetch?: typeof fetch } = {}): Promise<Pulled> {
  if (!SAP_ENTITIES[entity]) throw new SapPullError(`${entity} is not an SAP entity LCAPIX reads`)
  if (opts.since && !/^\d{4}-\d{2}-\d{2}$/.test(opts.since)) throw new SapPullError('changed since is a date as YYYY-MM-DD')
  if (opts.from && !/^\d{4}-\d{2}-\d{2}$/.test(opts.from)) throw new SapPullError('orders from is a date as YYYY-MM-DD')
  const f = opts.fetch ?? fetch
  const v4 = V4.has(entity)
  const top = opts.pageSize ?? 1000, maxPages = opts.maxPages ?? 500
  const changed = opts.since && SAP_CHANGED[entity] ? dateFilter(entity, SAP_CHANGED[entity], opts.since) : null
  const dated = opts.from && SAP_DATED[entity] ? dateFilter(entity, SAP_DATED[entity], opts.from) : null
  const filter = [changed, dated].filter(Boolean).join(' and ') || null
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (c.auth.kind === 'apiKey') headers.APIKey = c.auth.key
  else headers.Authorization = `Basic ${Buffer.from(`${c.auth.user}:${c.auth.password}`).toString('base64')}`
  const base = `${c.baseUrl}${entityPath(c, entity)}`
  const first = (skip: number) => {
    const q = new URLSearchParams()
    if (!v4) q.set('$format', 'json')
    q.set('$top', String(top))
    if (skip) q.set('$skip', String(skip))
    if (filter) q.set('$filter', filter)
    if (c.client) q.set('sap-client', c.client)
    return `${base}?${q.toString()}`
  }
  const records: unknown[] = []
  const empties: Record<string, number> = {}
  let context: string | null = null
  let url: string | null = first(0), pages = 0
  while (url) {
    if (++pages > maxPages) throw new SapPullError(`${entity}: more than ${maxPages} pages; pull it in parts (changed since a date)`)
    const res = await f(url, { headers })
    const text = await res.text()
    const parsed = parseOData(text)
    const body: any = parsed?.doc ?? null
    for (const [k, n] of Object.entries(parsed?.empties ?? {})) empties[k] = (empties[k] ?? 0) + n
    if (!res.ok) {
      const said = body?.error?.message?.value ?? body?.error?.message ?? text.slice(0, 200)
      throw new SapPullError(`${entity}: SAP answered ${res.status}${said ? `: ${said}` : ''}`, res.status)
    }
    const page: unknown[] | null = v4 ? (Array.isArray(body?.value) ? body.value : null) : (Array.isArray(body?.d?.results) ? body.d.results : Array.isArray(body?.d) ? body.d : null)
    if (!page) throw new SapPullError(`${entity}: SAP's answer was not an OData ${v4 ? 'v4' : 'v2'} list`)
    if (v4) context ??= typeof body['@odata.context'] === 'string' ? body['@odata.context'] : null
    // A v2 record names its type (__metadata), as the reader expects; added when a server leaves it out.
    records.push(...(v4 ? page : page.map((r: any) => (r?.__metadata?.type ? r : { __metadata: { type: `${SAP_ENTITIES[entity].service}.${entity}Type` }, ...r }))))
    const next: string | undefined = v4 ? body['@odata.nextLink'] : body?.d?.__next
    url = next ? new URL(next, `${base}/`).toString() : page.length === top ? first(records.length) : null
  }
  const service = SAP_ENTITIES[entity].service
  const document = v4 ? { '@odata.context': context ?? `$metadata#${entity}`, value: records } : { d: { results: records } }
  const since = changed ? opts.since! : null, from = dated ? opts.from! : null
  return { entity, service, fileName: `${service}.${entity}${since ? `.changed-since-${since}` : ''}${from ? `.from-${from}` : ''}.json`, document, records: records.length, pages, since, from, empties }
}

/** Every entity LCAPIX reads (or the ones named), one after another; a failed entity stops the pull and says which. */
export async function pullSap(c: SapConnection, opts: { entities?: string[]; since?: string; from?: string; pageSize?: number; fetch?: typeof fetch } = {}): Promise<Pulled[]> {
  const out: Pulled[] = []
  for (const e of opts.entities ?? Object.keys(SAP_ENTITIES)) out.push(await pullEntity(c, e, opts))
  return out
}
