/**
 * How much a company may keep (doc 15 R6.7, gap 9). Every file a company keeps (a Records drop, an SAP pull, an
 * original on the Documents page) is kept whole in Postgres (document_files), so the limits are ours, not a host's:
 *   - one file: 40 MB, the table's own CHECK (migrate-235); the DOE ITAC workbook (about 16 MB) fits whole;
 *   - one company: 250 MB of kept files in all (the largest real company in the local databases keeps 17.0 MB),
 *     LCAPIX_COMPANY_FILES_MAX_MB to change it for a deployment;
 *   - one drop on Records: 50 files, well inside the uploads limit of 300 an hour (lib/rate-limit.ts).
 * The server checks all of them; the browser checks them first so a person learns before anything is sent.
 *
 * Browser-safe: no server imports. The server says the company's figures (GET /api/w/files, `room`).
 */

/** One file, as document_files' CHECK allows (migrate-235). */
export const FILE_MAX_BYTES = 40 * 1024 * 1024
/** The multipart boundaries and small fields around the file. */
export const UPLOAD_OVERHEAD_BYTES = 64 * 1024
/** One company's kept files, unless the deployment sets LCAPIX_COMPANY_FILES_MAX_MB. */
export const COMPANY_FILES_DEFAULT_BYTES = 250 * 1024 * 1024
/** Files sent from one drop on Records; the rest are listed as not sent. */
export const FILES_PER_DROP = 50

const MB = 1024 * 1024

/** "4 KB", "16.0 MB", "250 MB": KB under 1 MB (a bill is a few KB), one decimal under 100 MB, whole above. */
export function sizeWords(bytes: number): string {
  if (bytes < MB) return `${bytes > 0 ? Math.max(1, Math.round(bytes / 1024)).toLocaleString('en-US') : 0} KB`
  const mb = bytes / MB
  return `${mb >= 100 ? Math.round(mb).toLocaleString('en-US') : mb.toFixed(1)} MB`
}

/** The company limit for this server: the setting when it is a positive number of MB, else 250 MB. */
export function companyMaxBytes(configured: string | undefined = typeof process === 'undefined' ? undefined : process.env.LCAPIX_COMPANY_FILES_MAX_MB): number {
  const n = Number(configured)
  return configured && Number.isFinite(n) && n > 0 ? Math.floor(n * MB) : COMPANY_FILES_DEFAULT_BYTES
}

/** What the browser shows and checks: the limits and what the company keeps now. */
export interface Room {
  file_bytes: number
  company_bytes: number
  used_bytes: number
  per_drop: number
}

/** Said when the upload is over the limit before its name is read (the body alone is too large). */
export const UPLOAD_TOO_LARGE = `One file can be at most ${sizeWords(FILE_MAX_BYTES)}, and this upload is larger. Nothing was kept. Save a smaller copy (one sheet, one year, or only the pages needed) and drop that.`

export function fileTooLarge(name: string, size: number): string {
  const smaller = /\.(step|stp|p21)$/i.test(name) ? 'Export the part alone, without threads or lettering, and drop that. You can still type what it weighs on the Library.' : 'Save a smaller copy (one sheet, one year, or only the pages needed) and drop that.'
  return `${name} is ${sizeWords(size)}, and one file can be at most ${sizeWords(FILE_MAX_BYTES)}. Nothing was kept. ${smaller}`
}

export function companyFull(name: string, size: number, used: number, max: number): string {
  const left = Math.max(0, max - used)
  return `${name} (${sizeWords(size)}) does not fit: the company keeps ${sizeWords(used)} of files and may keep ${sizeWords(max)}, so ${sizeWords(left)} is left. Nothing was kept. LCAPIX can raise the limit for the company.`
}

export function tooManyInDrop(name: string): string {
  return `Not sent: one drop takes at most ${FILES_PER_DROP} files. Drop ${name} and the others after it next.`
}

/** "Up to 40.0 MB a file; the company keeps 17.0 MB of 250 MB." */
export function roomWords(room: Room): string {
  return `Up to ${sizeWords(room.file_bytes)} a file and ${room.per_drop} files a drop; the company keeps ${sizeWords(room.used_bytes)} of the ${sizeWords(room.company_bytes)} it may keep.`
}

/**
 * The browser's check of one drop, in order: the first 50 files, each under the file limit, each still fitting what is
 * left (counting the ones before it in the drop). Returns what to send and what to list as not sent, with why. The
 * server checks again; this only saves sending what it would refuse.
 */
export function planDrop<F extends { name: string; size: number }>(files: F[], room: Room): { send: F[]; refused: Array<{ name: string; why: string }> } {
  const send: F[] = []
  const refused: Array<{ name: string; why: string }> = []
  let used = room.used_bytes
  files.forEach((f, i) => {
    if (i >= room.per_drop) refused.push({ name: f.name, why: tooManyInDrop(files[room.per_drop].name) })
    else if (f.size > room.file_bytes) refused.push({ name: f.name, why: fileTooLarge(f.name, f.size) })
    else if (used + f.size > room.company_bytes) refused.push({ name: f.name, why: companyFull(f.name, f.size, used, room.company_bytes) })
    else { send.push(f); used += f.size }
  })
  return { send, refused }
}
