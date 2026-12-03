/**
 * Layer 5's item matching (04-intake.md; decided after the C2.4 bake-off, Shreya 2026-11-16): a name from a file to
 * an item the company has. In order: the exact code, a match the company saved, spelling (V2's Ratcliff/Obershelp,
 * accepted at 0.70). Whatever is left goes into one question, with the closest item by meaning (local embeddings)
 * shown as the proposal for each name. A meaning match is only ever proposed, never taken: in the bake-off it put
 * four M4 screws of different lengths on the 20 mm page, silently, at 0.82 to 0.89.
 */
import { MATCH_ACCEPT, sequenceRatio } from '@/lib/ingest/maplca'
import { ServicesUnavailableError } from '@/lib/services/client'
import type { Question } from './read'

export interface NameQuery { ref: string; name: string; code?: string | null }
export interface Candidate { id: string; name: string; code?: string | null }
export interface Matched { ref: string; id: string; by: 'code' | 'saved' | 'spelling'; score?: number }
export interface MatchResult { matched: Matched[]; question: Question | null }

export async function matchItems(
  queries: NameQuery[],
  candidates: Candidate[],
  opts: { saved?: (name: string) => string | undefined; embed?: (texts: string[]) => Promise<number[][]> } = {},
): Promise<MatchResult> {
  const matched: Matched[] = []
  const left: NameQuery[] = []
  const byCode = new Map(candidates.filter((c) => c.code).map((c) => [String(c.code).trim().toLowerCase(), c]))
  for (const q of queries) {
    const code = q.code ? byCode.get(q.code.trim().toLowerCase()) : undefined
    if (code) { matched.push({ ref: q.ref, id: code.id, by: 'code' }); continue }
    const saved = opts.saved?.(q.name)
    if (saved && candidates.some((c) => c.id === saved)) { matched.push({ ref: q.ref, id: saved, by: 'saved' }); continue }
    const best = candidates
      .map((c) => ({ c, score: sequenceRatio(q.name.toLowerCase(), c.name.toLowerCase()) }))
      .sort((a, b) => b.score - a.score)[0]
    if (best && best.score >= MATCH_ACCEPT) matched.push({ ref: q.ref, id: best.c.id, by: 'spelling', score: best.score })
    else left.push(q)
  }
  if (!left.length) return { matched, question: null }

  let proposals: Question['proposals'] | undefined
  let note = ''
  if (opts.embed) {
    try {
      const vecs = await opts.embed([...candidates.map((c) => c.name), ...left.map((q) => q.name)])
      const cv = vecs.slice(0, candidates.length)
      const dot = (a: number[], b: number[]) => a.reduce((s, x, i) => s + x * b[i], 0)
      proposals = {}
      left.forEach((q, i) => {
        const qv = vecs[candidates.length + i]
        const best = candidates.map((c, j) => ({ c, score: dot(qv, cv[j]) })).sort((a, b) => b.score - a.score)[0]
        proposals![q.ref] = { value: best.c.id, reason: `closest in meaning: "${best.c.name}" (${best.score.toFixed(2)}); not taken until you confirm it` }
      })
    } catch (e) {
      if (!(e instanceof ServicesUnavailableError)) throw e
      note = ' No proposals: the local services are not running.'
    }
  }
  return {
    matched,
    question: {
      code: 'match_item',
      text: `${left.length} name${left.length > 1 ? 's' : ''} did not match an item by code or spelling: confirm or correct the proposed item for each.${note}`,
      covers: left.map((q) => q.ref),
      proposed: '',
      reason: `spelling below ${MATCH_ACCEPT}; a match by meaning is only proposed (tested on 58 parts, it took the wrong size of a part 6 times)`, // the C2.4 bake-off
      ...(proposals ? { proposals } : {}),
    },
  }
}
