/**
 * What the workspace logic asks of storage for a file's bytes. Since plan 08's P1 a company lives in V2's tables
 * (lib/workspace/sql.ts: sqlStore keeps the bytes in document_files, loadWorkspace and persistWorkspace read and write
 * the rest); the JSON document of migrate-234 is gone (migrate-236).
 */

export interface WorkspaceStore {
  /** Keep a file's bytes; a store that keeps files as records returns the file's id. */
  putBytes(orgId: number, sha256: string, name: string, bytes: Buffer): Promise<string | void>
  getBytes(orgId: number, sha256: string): Promise<Buffer | null>
}
