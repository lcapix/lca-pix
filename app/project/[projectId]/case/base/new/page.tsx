// The older "new base case" address. New cases are made on one form (E18,
// /case/new); this sends an old link or bookmark there.

import { redirect } from 'next/navigation'

export default async function OlderBaseCaseRoute({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params
  redirect(`/project/${encodeURIComponent(projectId)}/case/new`)
}
