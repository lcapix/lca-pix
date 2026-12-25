/**
 * Ask the expert, check its reply, and when the check refuses it, ask once more with the reasons. A second refusal, or a
 * failed call, keeps nothing. There is no third call. The second request carries the first payload again and the
 * reasons, which are written here and name nothing but the payload's own labels.
 */
import { AgentFailed, agentRequest, callModel } from '../call'
import { ground, type ExpertOutput } from './ground'
import { assertKnown, OUTPUT_SCHEMA, SYSTEM, type ExpertPayload } from './payload'

export interface Reply { json: unknown; servedBy: string; tokensIn: number; tokensOut: number }
export type Ask = (request: ReturnType<typeof expertRequest>) => Promise<Reply>
export interface ExpertAnswer { output: ExpertOutput; servedBy: string; tokensIn: number; tokensOut: number; askedAgain: boolean; refusedFirst: string[] }

/** The whole request: the model, the fixed instructions and schema, and the payload. Nothing else is sent. */
export function expertRequest(payload: ExpertPayload, refused: string[] = []) {
  assertKnown(payload)
  const base = agentRequest({ files: [], names: [] })
  return {
    ...base,
    output_config: { effort: 'high' as const, format: { type: 'json_schema' as const, schema: OUTPUT_SCHEMA as unknown as Record<string, unknown> } },
    system: SYSTEM,
    messages: [{ role: 'user' as const, content: JSON.stringify(payload) + (refused.length ? `\n\nYour last reply was refused by the check. Reply again in full and mend this:\n${refused.map((r) => `- ${r}`).join('\n')}` : '') }],
  }
}

export async function askExpert(payload: ExpertPayload, ask: Ask = (r) => callModel(r)): Promise<ExpertAnswer> {
  const first = await ask(expertRequest(payload))
  const a = ground(first.json, payload)
  if (a.ok) return { output: a.output!, servedBy: first.servedBy, tokensIn: first.tokensIn, tokensOut: first.tokensOut, askedAgain: false, refusedFirst: [] }
  let second: Reply
  try { second = await ask(expertRequest(payload, a.refused)) } catch (e) {
    if (!(e instanceof AgentFailed)) throw e
    throw new AgentFailed(`The expert's reply was refused, and asking again failed: ${e.message}`, first.tokensIn + e.tokensIn, first.tokensOut + e.tokensOut, first.servedBy)
  }
  const tokensIn = first.tokensIn + second.tokensIn, tokensOut = first.tokensOut + second.tokensOut
  const b = ground(second.json, payload)
  if (!b.ok) throw new AgentFailed(`The expert's reply was refused twice, so nothing of it is kept. ${b.refused.slice(0, 3).join(' ')}`, tokensIn, tokensOut, second.servedBy)
  return { output: b.output!, servedBy: [...new Set([first.servedBy, second.servedBy])].join(', ').slice(0, 60), tokensIn, tokensOut, askedAgain: true, refusedFirst: a.refused }
}
