/**
 * Ask the agent, check its answer, and when the answer leaves names out, ask once more about only those names
 * (Shreya, 2026-12-03, "yes to all" to discovery's three calls: retry once when the model leaves names out).
 *
 * The second request is a part of the first payload (lib/agent/payload.ts resend): the left-out names as the first
 * request sent them, with their ids, kinds and rows, and the labels and kinds of the files those rows cite. Nothing goes
 * that the first did not send (AG-10). Both answers pass the same grounding check (lib/agent/ground.ts). A name the
 * second answer still leaves out is asked as a plain question, as before; there is no third call. When the second call
 * fails, the first answer is kept as it was checked, and the left-out names stay questions.
 */
import { AgentFailed, askAgent, type AgentAnswer } from './call'
import { ground, type Grounded } from './ground'
import { resend, type AgentPayload, type PayloadKey } from './payload'

export interface Answered {
  grounded: Grounded
  /** The ids the first answer left out, sent once more; empty when it settled every name. */
  resent: string[]
  /** Each answer received, in order: the first, and the second when one was asked for and came. */
  calls: AgentAnswer[]
  /** Why the second call gave no answer, when it was made and failed. */
  retryFailed: string | null
  /** The model(s) that answered. */
  servedBy: string
  /** Both calls' tokens added up, a failed second call's included. */
  tokensIn: number
  tokensOut: number
}

export async function answerNames(payload: AgentPayload, key: PayloadKey, ask: (p: AgentPayload) => Promise<AgentAnswer> = (p) => askAgent(p)): Promise<Answered> {
  const first = await ask(payload)
  const once = ground(first.output, payload, key)
  const alone = { grounded: once, calls: [first], retryFailed: null, servedBy: first.servedBy, tokensIn: first.tokensIn, tokensOut: first.tokensOut }
  if (!once.leftOut.length) return { ...alone, resent: [] }
  const sent = resend(payload, once.leftOut)
  try {
    const second = await ask(sent)
    return {
      grounded: ground(first.output, payload, key, { output: second.output, sent }),
      resent: once.leftOut,
      calls: [first, second],
      retryFailed: null,
      servedBy: [...new Set([first.servedBy, second.servedBy])].join(', ').slice(0, 60),
      tokensIn: first.tokensIn + second.tokensIn,
      tokensOut: first.tokensOut + second.tokensOut,
    }
  } catch (e) {
    if (!(e instanceof AgentFailed)) throw e
    return { ...alone, resent: once.leftOut, retryFailed: e.message, tokensIn: first.tokensIn + e.tokensIn, tokensOut: first.tokensOut + e.tokensOut }
  }
}
