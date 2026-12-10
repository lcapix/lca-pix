/**
 * The local services (stage C2): a typed choice from a small local model, OCR
 * for scans, and embeddings for matching names. They run as a separate process
 * (`~/lca/lcapix-services/serve.py`, later Shreya's backend server), so the app
 * carries none of them; only the address changes when they move
 * (`LCAPIX_SERVICES_URL`).
 *
 * When the services are not there, a reading that needs them says so and stops
 * (ServicesUnavailableError). Nothing falls back silently to a weaker reading.
 * The model may only pick from the list it is given, or say "unsure"; an answer
 * outside the list is refused here as well as by the service's grammar. It never
 * supplies a number.
 */

export const DEFAULT_SERVICES_URL = 'http://127.0.0.1:8765'

/**
 * The services' shared secret (R6.12): on a server of their own they answer only requests that carry it
 * (lcapix-services/serve.py, LCAPIX_SERVICES_TOKEN on both sides). Unset (the services on this machine), none is sent.
 */
export function servicesHeaders(contentType: string, env: Record<string, string | undefined> = process.env): Record<string, string> {
  const token = env.LCAPIX_SERVICES_TOKEN?.trim()
  return token ? { 'content-type': contentType, authorization: `Bearer ${token}` } : { 'content-type': contentType }
}

export function servicesUrl(): string {
  return (process.env.LCAPIX_SERVICES_URL || DEFAULT_SERVICES_URL).replace(/\/+$/, '')
}

/** The services could not be reached: nothing was read. */
export class ServicesUnavailableError extends Error {
  constructor(readonly url: string, cause?: unknown) {
    super(
      `The local services are not running at ${url} (OCR, the local model and embeddings). ` +
        'Start them (lcapix-services/serve.py) and read the file again; nothing was read from it.',
    )
    this.name = 'ServicesUnavailableError'
    if (cause !== undefined) (this as { cause?: unknown }).cause = cause
  }
}

/** The services answered, but with a refusal or an answer that breaks the contract. */
export class ServicesError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message)
    this.name = 'ServicesError'
  }
}

async function call<T>(path: string, body: BodyInit, contentType: string, timeoutMs: number): Promise<T> {
  const url = servicesUrl()
  let res: Response
  try {
    res = await fetch(`${url}${path}`, {
      method: 'POST',
      headers: servicesHeaders(contentType),
      body,
      signal: AbortSignal.timeout(timeoutMs),
    })
  } catch (e) {
    throw new ServicesUnavailableError(url, e)
  }
  const text = await res.text()
  if (!res.ok) {
    let detail = text
    try {
      detail = String((JSON.parse(text) as { detail?: unknown }).detail ?? text)
    } catch { /* not JSON */ }
    throw new ServicesError(`${path} refused (${res.status}): ${detail}`.slice(0, 500), res.status)
  }
  try {
    return JSON.parse(text) as T
  } catch {
    throw new ServicesError(`${path} answered with something that is not JSON`, res.status)
  }
}

export const UNSURE = 'unsure' as const

export interface Choice<T extends string> {
  choice: T | typeof UNSURE
  model: string
  ms: number
}

/** One typed choice: one of `options`, or "unsure" (which goes to a person). */
export async function choose<T extends string>(
  question: string,
  evidence: string,
  options: readonly T[],
): Promise<Choice<T>> {
  if (options.length < 2) throw new ServicesError('a choice needs at least two options')
  if (options.some((o) => o === UNSURE)) throw new ServicesError('"unsure" is always allowed and is not an option')
  const out = await call<{ choice: string; model: string; ms: number }>(
    '/choose',
    JSON.stringify({ question, evidence, options }),
    'application/json',
    120_000,
  )
  if (out.choice !== UNSURE && !(options as readonly string[]).includes(out.choice)) {
    throw new ServicesError(`the model answered "${out.choice}", which is not one of the options`)
  }
  return out as Choice<T>
}

export interface OcrBox {
  text: string
  /** RapidOCR's confidence, 0 to 1. */
  score: number
  /** Four corners in PDF points, origin at the top left of the page. */
  box: [number, number][]
}
export interface OcrPage {
  page: number
  width: number
  height: number
  boxes: OcrBox[]
}
export interface OcrResult {
  pages: OcrPage[]
  page_count: number
  scale: number
  engine: string
  ms: number
}

/** Render a PDF's pages and read them by OCR. Every value taken from this must carry the `ocr` flag. */
export async function ocrPdf(
  bytes: Uint8Array,
  opts: { scale?: number; firstPage?: number; lastPage?: number } = {},
): Promise<OcrResult> {
  const q = new URLSearchParams({ scale: String(opts.scale ?? 2), first_page: String(opts.firstPage ?? 1) })
  if (opts.lastPage) q.set('last_page', String(opts.lastPage))
  return call<OcrResult>(`/ocr?${q}`, bytes as unknown as BodyInit, 'application/pdf', 300_000)
}

/** Normalised 384-dimension vectors (bge-small-en-v1.5): their dot product is the cosine similarity. */
export async function embed(texts: readonly string[]): Promise<number[][]> {
  const out = await call<{ vectors: number[][]; dimensions: number }>(
    '/embed',
    JSON.stringify({ texts }),
    'application/json',
    60_000,
  )
  if (out.vectors.length !== texts.length) throw new ServicesError('/embed returned a different number of vectors')
  return out.vectors
}
