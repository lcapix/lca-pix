'use client'

// Records: Checks and readiness (plan 08 P4). V2's /books/readiness screen, its own component, in the /w frame (lib/workspace/places.json).
// Under it, what the records cover month by month and how the model ties to them (moved here from the Records list
// with the V2 designs, 2026-12-03: the list and its reading on Records, the checks of the records on this tab).
import { ReadinessPage } from '@/components/lcapix/books/readiness-page'
import { Coverage, Ties } from '@/components/lcapix/workspace/coverage-ties'
import { Pad } from '@/components/lcapix/workspace/ws'

// Coverage and ties sit outside the books' own gate (a person who may not open the books still sees what the records
// cover, as they did on the Records list).
export default function Page() {
  return (
    <>
      <ReadinessPage />
      <Pad><Coverage /><Ties /></Pad>
    </>
  )
}
