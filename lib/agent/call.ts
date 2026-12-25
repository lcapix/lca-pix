/**
 * The one call to the Anthropic API: the payload (names, kinds and row references only, lib/agent/payload.ts) in, the
 * agent's placements out, validated against OUTPUT_SCHEMA. Server only: the key is read from the environment here and
 * never logged, returned or sent to the browser.
 */
import Anthropic from '@anthropic-ai/sdk'
import { AgentOutput } from './ground'
import { AGENT_MODEL, OUTPUT_SCHEMA, SYSTEM, type AgentPayload } from './payload'

export interface AgentAnswer {
  output: AgentOutput
  /** The model that answered (the API may fall back to another model on a refusal). */
  servedBy: string
  tokensIn: number
  tokensOut: number
}

/** The agent could not answer: the reason in plain words, kept on the run's row. */
export class AgentFailed extends Error {
  constructor(message: string, readonly tokensIn = 0, readonly tokensOut = 0, readonly servedBy: string | null = null) {
    super(message)
    this.name = 'AgentFailed'
  }
}

export const agentConfigured = () => !!process.env.ANTHROPIC_API_KEY

/** The request the payload makes: everything the API receives besides the key. */
export function agentRequest(payload: AgentPayload) {
  return {
    model: AGENT_MODEL,
    max_tokens: 64000,
    thinking: { type: 'adaptive' as const },
    output_config: { effort: 'high' as const, format: { type: 'json_schema' as const, schema: OUTPUT_SCHEMA as unknown as Record<string, unknown> } },
    system: SYSTEM,
    messages: [{ role: 'user' as const, content: JSON.stringify(payload) }],
    // On a refusal the API answers with its recommended fallback model instead of stopping (servedBy says which).
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default' as const,
  }
}

/** One request and its answer as JSON, or AgentFailed in plain words. The expert (lib/agent/expert) asks through it too. */
export async function callModel(request: ReturnType<typeof agentRequest>, client = new Anthropic()): Promise<{ json: unknown; servedBy: string; tokensIn: number; tokensOut: number }> {
  let msg: Anthropic.Beta.BetaMessage
  try {
    msg = await client.beta.messages.stream(request).finalMessage()
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) throw new AgentFailed('The agent could not sign in to the API: the key was refused')
    if (e instanceof Anthropic.RateLimitError) throw new AgentFailed('The API is busy (rate limit): try again in a minute')
    if (e instanceof Anthropic.BadRequestError && /credit balance/i.test(e.message)) throw new AgentFailed('The API account has no credit left: add credit to the Anthropic account, then ask again')
    if (e instanceof Anthropic.BadRequestError) throw new AgentFailed(`The API refused the request (${e.message.replace(/^\d+\s*/, '').replace(/\{[\s\S]*"message":"([^"]+)"[\s\S]*\}/, '$1').slice(0, 200)})`)
    if (e instanceof Anthropic.APIError) throw new AgentFailed(`The API answered with an error (${e.status ?? 'no status'})`)
    throw new AgentFailed('The API could not be reached')
  }
  const tokensIn = (msg.usage.input_tokens ?? 0) + (msg.usage.cache_creation_input_tokens ?? 0) + (msg.usage.cache_read_input_tokens ?? 0)
  const tokensOut = msg.usage.output_tokens ?? 0
  if (msg.stop_reason === 'refusal') throw new AgentFailed('The model declined to answer', tokensIn, tokensOut, msg.model)
  if (msg.stop_reason === 'max_tokens') throw new AgentFailed('The answer was cut off before it finished', tokensIn, tokensOut, msg.model)
  const text = msg.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('')
  let json: unknown
  try { json = JSON.parse(text) } catch { throw new AgentFailed('The answer was not in the agreed form', tokensIn, tokensOut, msg.model) }
  return { json, servedBy: msg.model, tokensIn, tokensOut }
}

export async function askAgent(payload: AgentPayload, client = new Anthropic()): Promise<AgentAnswer> {
  const { json, servedBy, tokensIn, tokensOut } = await callModel(agentRequest(payload), client)
  const parsed = AgentOutput.safeParse(json)
  if (!parsed.success) throw new AgentFailed('The answer did not match the agreed form', tokensIn, tokensOut, servedBy)
  return { output: parsed.data, servedBy, tokensIn, tokensOut }
}

/** Opus 5.5 on the Claude API: $4 per million tokens in, $20 per million out (claude-api skill, cached 2026-11-03). */
export const costUsd = (tokensIn: number, tokensOut: number) => (tokensIn * 4 + tokensOut * 20) / 1_000_000
