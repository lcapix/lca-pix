'use client'

// The places of each /w screen (plan 08 P4): V2's screens carried in the new frame, from lib/workspace/places.json.
// A screen with places gets a row of tabs (its own answer first); a place is V2's own screen component.

import type React from 'react'
import { useContext } from 'react'
import Link from 'next/link'
import places from '@/lib/workspace/places.json'
import { BooksContext, Question } from './ws'

// ledger: read-only when the books are kept in an ERP. books: the ledger itself, hidden when they are kept elsewhere.
interface Place { slug: string; label: string; v2: string | null; ledger?: boolean; books?: boolean }
interface Screen { href: string; label: string; places: Place[] }
const SCREENS = places.screens as Screen[]

/** The screen a path belongs to. */
export const screenOf = (path: string): Screen | undefined => SCREENS.find((s) => path === s.href || path.startsWith(`${s.href}/`))

/** The label of where a path is within its screen: its place's label, or the screen's own first tab; null elsewhere. */
export const placeLabel = (path: string): string | null => {
  const s = screenOf(path)
  if (!s) return null
  if (path === s.href) return s.href === '/w/settings' ? 'All settings' : s.label
  return s.places.find((p) => path === `${s.href}/${p.slug}` || path.startsWith(`${s.href}/${p.slug}/`))?.label ?? null
}

/** ACT-1: whether a /w path is one of the ledger's own places (hidden while the books are kept elsewhere). */
export const isBooksPlace = (path: string): boolean => {
  const s = screenOf(path)
  return !!s?.places.some((p) => p.books && (path === `${s.href}/${p.slug}` || path.startsWith(`${s.href}/${p.slug}/`)))
}

/** ACT-1: the places shown: a company that keeps its books elsewhere does not see the ledger's own places. */
const shown = (ps: Place[], books: string | null) => ps.filter((p) => !(p.books && books === 'elsewhere'))

export function PlaceTabs({ path }: { path: string }) {
  const books = useContext(BooksContext)
  const s = screenOf(path)
  const places = s ? shown(s.places, books) : []
  if (!s || !places.length) return null
  const tabs = [{ href: s.href, label: s.href === '/w/settings' ? 'All settings' : s.label }, ...places.map((p) => ({ href: `${s.href}/${p.slug}`, label: p.label }))]
  // V1's tab row under the page head: the place a person is on is bold, with the green line under it.
  return (
    <nav aria-label={`${s.label} places`} className="ds-placetabs">
      {tabs.map((t) => (
        <Link key={t.href} href={t.href} className="ds-placetab" aria-current={path === t.href ? 'page' : undefined}>
          {t.label}
        </Link>
      ))}
    </nav>
  )
}

/** A screen whose answer is its places (Settings): each one named, with what it holds. */
export function PlaceList({ screen, question, children }: { screen: string; question: string; children?: React.ReactNode }) {
  const books = useContext(BooksContext)
  const s = SCREENS.find((x) => x.href === screen)
  return (
    <>
      <Question q={question} />
      <div className="ds-content ds-pad">
        {children}
        {/* The screen's name heads its list of places, as V1's card head (it sat in the answer before). */}
        <div className="ds-card ds-sec">
          <div className="ds-sec-head"><h1 className="ds-sec-title">{s?.label}</h1></div>
          {shown(s?.places ?? [], books).map((p) => (
            <div key={p.slug} className="ds-row ds-place-row">
              <Link className="ds-place-link" href={`${screen}/${p.slug}`}>{p.label}</Link>
              <span style={{ color: 'var(--ds-text-3)' }}>{p.ledger ? 'the books: read-only when they are kept in an ERP' : ''}</span>
            </div>
          ))}
        </div>
      </div>
    </>
  )
}
