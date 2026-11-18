/**
 * Where a workspace lives: in memory for tests and journeys, in Postgres for the app (migrate-234: one document per
 * company, and the file bytes beside it). Loading an absent workspace gives a new one with the cited Library.
 *
 * FROZEN (plan 08, stage P0c, 2026-11-18): no new fields or features on the JSON workspace. Business data belongs in
 * V2's tables; stage P1 moves every part of this document there (see 08's P1 table) and migrate-235 drops it.
 */
import type { PoolConnection } from '@/lib/db'
import { CLASS_FACTORS, LIBRARY_ITEMS } from './library'
import type { Workspace } from './types'

export interface WorkspaceStore {
  load(orgId: number): Promise<Workspace>
  save(orgId: number, ws: Workspace): Promise<void>
  putBytes(orgId: number, sha256: string, name: string, bytes: Buffer): Promise<void>
  getBytes(orgId: number, sha256: string): Promise<Buffer | null>
}

export function newWorkspace(name = 'My company'): Workspace {
  return {
    version: 1, company: { name }, files: [], library: structuredClone(LIBRARY_ITEMS), classFactors: structuredClone(CLASS_FACTORS),
    products: [], site: {}, plan: { status: {} }, forecast: { years: 5, outlook: 'reference' }, memory: {},
  }
}

export class MemoryWorkspaces implements WorkspaceStore {
  private docs = new Map<number, string>()
  private blobs = new Map<string, Buffer>()
  async load(orgId: number) { const d = this.docs.get(orgId); return d ? (JSON.parse(d) as Workspace) : newWorkspace() }
  async save(orgId: number, ws: Workspace) { this.docs.set(orgId, JSON.stringify(ws)) }
  async putBytes(orgId: number, sha: string, _name: string, bytes: Buffer) { this.blobs.set(`${orgId}:${sha}`, bytes) }
  async getBytes(orgId: number, sha: string) { return this.blobs.get(`${orgId}:${sha}`) ?? null }
}

/** The app's store on one connection (already scoped to the company by withOrg). */
export function pgWorkspaces(conn: PoolConnection): WorkspaceStore {
  const q = async (sql: string, params: unknown[]) => (await conn.query(sql, params))[0] as any[]
  return {
    async load(orgId) {
      const [r] = await q(`SELECT doc FROM workspaces WHERE org_id = ?`, [orgId])
      return r ? ((typeof r.doc === 'string' ? JSON.parse(r.doc) : r.doc) as Workspace) : newWorkspace()
    },
    async save(orgId, ws) {
      await q(`INSERT INTO workspaces (org_id, doc, updated_at) VALUES (?, ?, now()) ON CONFLICT (org_id) DO UPDATE SET doc = EXCLUDED.doc, updated_at = now()`, [orgId, JSON.stringify(ws)])
    },
    async putBytes(orgId, sha, name, bytes) {
      await q(`INSERT INTO workspace_files (org_id, sha256, file_name, bytes) VALUES (?, ?, ?, ?) ON CONFLICT (org_id, sha256) DO NOTHING`, [orgId, sha, name.slice(0, 255), bytes])
    },
    async getBytes(orgId, sha) {
      const [r] = await q(`SELECT bytes FROM workspace_files WHERE org_id = ? AND sha256 = ?`, [orgId, sha])
      return r ? Buffer.from(r.bytes) : null
    },
  }
}
