'use client'

// One case's analytics (V2 Phase 2h), where the project header's Analytics
// button goes (?caseId= picks the case; else the base case).

import { Suspense } from 'react'
import { CaseAnalyticsPage } from '@/components/lcapix/project/case-analytics-page'

export default function ProjectAnalyticsPage() {
  return (
    <Suspense>
      <CaseAnalyticsPage />
    </Suspense>
  )
}
