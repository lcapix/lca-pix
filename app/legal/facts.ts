/**
 * What the legal pages state that depends on the deployment (doc 15 R6.12: "/legal/security says what is true").
 * Every line traces to code or to a setting; the pages read the settings at request time, so an outside service is
 * listed exactly when it is switched on.
 *
 * HOSTING is filled in at R6.13, when the host and the database are chosen (DEPLOY_RUNBOOK.md); until then the pages
 * say the host is named before the service opens.
 */

export const HOSTING: { app: string; database: string } | null = null

export const LEGAL_UPDATED = 'December 10, 2026'

export interface OutsideService {
  name: string
  what: string
  sent: string
}

/** The outside AI services this deployment uses, read from the settings that switch them on. */
export function outsideAi(env: Record<string, string | undefined> = process.env): OutsideService[] {
  const out: OutsideService[] = []
  if (env.ANTHROPIC_API_KEY?.trim()) {
    out.push({
      name: 'Anthropic',
      what: 'Drawing the plant map from the files you add, when you ask for it.',
      sent: 'The names your files print (work centres, lines, steps, products, energy), what each was read as, and the row it is on. Not the files, not their names, and no amounts.',
    })
  }
  if (env.HF_TOKEN?.trim()) {
    out.push({
      name: 'Hugging Face',
      what: 'Describing a run in words (Magic Insights), and structuring a document in the classic import, when you use them.',
      sent: 'For a description: the run\'s computed figures and the names of its steps and materials. For a structured document: the text read from that document.',
    })
  }
  return out
}
