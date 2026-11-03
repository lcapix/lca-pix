// The old results URL. In the workspace, results are the case's Results tab:
// /results?run=7 goes to ?tab=results&run=7.

import { redirect } from 'next/navigation'

export default async function ResultsRoute({
  params,
  searchParams,
}: {
  params: Promise<{ projectId: string; caseId: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const { projectId, caseId } = await params
  const run = (await searchParams).run
  const keep = typeof run === 'string' && /^\d{1,12}$/.test(run) ? `&run=${run}` : ''
  redirect(`/project/${encodeURIComponent(projectId)}/case/${encodeURIComponent(caseId)}?tab=results${keep}`)
}
