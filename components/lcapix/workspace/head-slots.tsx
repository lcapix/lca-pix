'use client'

// The page head of every /w screen, as the V2 screen designs draw it (~/Downloads/v2-design, 2026-12-03): crumbs over a
// title with the screen's question beside it, the screen's actions at the end, its tabs under it. The shell draws the
// head; a screen sends its question, actions and (where it has one) its own title up into it, so the head stays put
// while the body scrolls. Visual only: the words and controls are the screen's own, unchanged.

import { createContext, useContext, useEffect, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

export interface HeadSlots {
  meta: HTMLElement | null
  end: HTMLElement | null
  under: HTMLElement | null
  setTitle: (t: string | null) => void
}
export const HeadSlotsContext = createContext<HeadSlots | null>(null)
export const useHeadSlots = () => useContext(HeadSlotsContext)

/**
 * A screen's parts of the head: `title` replaces the place's name (a product's name), `meta` sits beside the title (the
 * question), `under` under it (a line about the question), `actions` at the head's end.
 */
export function HeadParts({ title, meta, under, actions }: { title?: string | null; meta?: ReactNode; under?: ReactNode; actions?: ReactNode }) {
  const s = useHeadSlots()
  const setTitle = s?.setTitle
  useEffect(() => {
    if (!setTitle || !title) return
    setTitle(title)
    return () => setTitle(null)
  }, [setTitle, title])
  if (!s) return null
  return (
    <>
      {meta != null && meta !== false && s.meta ? createPortal(meta, s.meta) : null}
      {under != null && under !== false && s.under ? createPortal(under, s.under) : null}
      {actions && s.end ? createPortal(actions, s.end) : null}
    </>
  )
}
