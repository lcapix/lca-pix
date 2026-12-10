/**
 * What the workspace logic asks of storage for a file's bytes. Since plan 08's P1 a company lives in V2's tables
 * (lib/workspace/sql.ts: sqlStore keeps the bytes in document_files, loadWorkspace and persistWorkspace read and write
 * the rest); the JSON document of migrate-234 is gone (migrate-236).
 */

import type { Room } from '@/lib/uploads/limits'

export interface WorkspaceStore {
  /** Keep a file's bytes; a store that keeps files as records returns the file's id. */
  putBytes(orgId: number, sha256: string, name: string, bytes: Buffer): Promise<string | void>
  getBytes(orgId: number, sha256: string): Promise<Buffer | null>
  /** R6.7: refuse, before the file is read, one that is over a file's limit or would take the company past its own. */
  checkRoom?(orgId: number, name: string, size: number): Promise<void>
  /** R6.7: the limits and what the company keeps, so the browser checks a drop before sending it. */
  room?(orgId: number): Promise<Room>
}
