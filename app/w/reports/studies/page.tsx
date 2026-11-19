'use client'

// Reports: Study reports (plan 08 P4). V2's /reports screen, its own component, in the /w frame (lib/workspace/places.json).
import { Suspense } from 'react'
import { ReportsPage } from '@/components/lcapix/reports/reports-page'

export default function Page() {
  return <Suspense fallback={null}><ReportsPage /></Suspense>
}
