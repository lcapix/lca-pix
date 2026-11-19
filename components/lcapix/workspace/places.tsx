'use client'

// The places of each /w screen (plan 08 P4): V2's screens carried in the new frame, from lib/workspace/places.json.
// A screen with places gets a row of tabs (its own answer first); a place is V2's own screen component.

import type React from 'react'
import Link from 'next/link'
import places from '@/lib/workspace/places.json'
import { Question } from './ws'

interface Place { slug: string; label: string; v2: string | null; ledger?: boolean }
interface Screen { href: string; label: string; places: Place[] }
const SCREENS = places.screens as Screen[]

/** The screen a path belongs to. */
export const screenOf = (path: string): Screen | undefined => SCREENS.find((s) => path === s.href || path.startsWith(`${s.href}/`))

export function PlaceTabs({ path }: { path: string }) {
  const s = screenOf(path)
  if (!s || !s.places.length) return null
  const tabs = [{ href: s.href, label: s.href === '/w/settings' ? 'All settings' : s.label }, ...s.places.map((p) => ({ href: `${s.href}/${p.slug}`, label: p.label }))]
  return (
    <nav aria-label={`${s.label} places`} className="ds-content" style={{ paddingBottom: 0 }}>
      <div style={{ display: 'flex', flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
      {tabs.map((t) => (
        <Link key={t.href} href={t.href} className="ds-btn ds-btn--small" aria-current={path === t.href ? 'page' : undefined}
          style={path === t.href ? { background: 'var(--ds-row-selected)', borderColor: 'var(--ds-green)', fontWeight: 600 } : undefined}>
          {t.label}
        </Link>
      ))}
      </div>
    </nav>
  )
}

/** A screen whose answer is its places (Settings): each one named, with what it holds. */
export function PlaceList({ screen, question, children }: { screen: string; question: string; children?: React.ReactNode }) {
  const s = SCREENS.find((x) => x.href === screen)
  return (
    <>
      <Question q={question}><h1 className="ds-h1" style={{ margin: 0 }}>{s?.label}</h1></Question>
      <div className="ds-content" style={{ display: 'grid', gap: 16 }}>
        {children}
        <div className="ds-card">
          {(s?.places ?? []).map((p) => (
            <div key={p.slug} className="ds-row" style={{ display: 'flex', justifyContent: 'space-between', padding: '12px 16px', borderTop: '1px solid var(--ds-border)' }}>
              <Link href={`${screen}/${p.slug}`}>{p.label}</Link>
              <span style={{ color: 'var(--ds-text-3)' }}>{p.ledger ? 'the books: read-only when they are kept in an ERP' : ''}</span>
            </div>
          ))}
        </div>
      </div>
    </>
  )
}
