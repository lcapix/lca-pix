'use client'

// A project opens on its Cases (E07), its working page; there is no separate
// overview. A project not among those the shell loaded (missing, or not shared
// with this person) says so (the server answers 404 and sends none of its data).

import Link from 'next/link'
import { useParams, useRouter } from 'next/navigation'
import { useEffect } from 'react'
import { EmptyState } from '@/components/lcapix/ds'
import { useShellData } from '@/lib/shell/use-shell'

export default function ProjectPage() {
  const params = useParams()
  const router = useRouter()
  const projectId = Number(params.projectId)
  const { projects, status } = useShellData()
  const here = projects.find((p) => p.project_id === projectId)
  useEffect(() => {
    if (here) router.replace(`/project/${projectId}/cases`)
  }, [here, projectId, router])
  if (status === 'ready' && !here) {
    return (
      <div className="np">
        <h1 className="ds-title" style={{ margin: '0 0 12px' }}>
          Project not found
        </h1>
        <EmptyState
          line="This project is not here. It may have been deleted, or it is not shared with you."
          action={
            <Link className="ds-btn" href="/home">
              Go to Home
            </Link>
          }
        />
      </div>
    )
  }
  return (
    <div className="np" role="status" style={{ color: 'var(--ds-text-2)' }}>
      Opening the project…
    </div>
  )
}
