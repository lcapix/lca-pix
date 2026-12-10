// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest'
import type React from 'react'

// The fonts are kept in the repo (app/fonts): next/font/local, called once per font, sans first.
vi.mock('next/font/local', () => {
  let n = 0
  return { default: () => ({ variable: n++ % 2 === 0 ? 'font-sans' : 'font-mono' }) }
})
vi.mock('@/components/global/command-palette', () => ({ GlobalCommandPalette: () => null }))
vi.mock('@/components/global/shortcut-help', () => ({ ShortcutHelp: () => null }))
vi.mock('@/components/global/route-progress', () => ({ RouteProgress: () => null }))
vi.mock('@/components/global/scroll-progress', () => ({ ScrollProgress: () => null }))
// R6.10: the layout reads this request's script nonce (set by middleware.ts).
vi.mock('next/headers', () => ({ headers: async () => new Headers({ 'x-nonce': 'nonce-for-this-request' }) }))

import RootLayout from '@/app/layout'
import { Toaster } from '@/components/ui/sonner'
import { ThemeProvider } from '@/components/theme-provider'

function findAll(node: unknown, match: (el: React.ReactElement) => boolean): React.ReactElement[] {
  const out: React.ReactElement[] = []
  const walk = (n: unknown) => {
    if (Array.isArray(n)) return n.forEach(walk)
    if (!n || typeof n !== 'object' || !('props' in (n as any))) return
    const el = n as React.ReactElement<any>
    if (match(el)) out.push(el)
    walk(el.props?.children)
  }
  walk(node)
  return out
}

describe('RootLayout', () => {
  // X-UI-1: 30 files call toast(); without a mounted container none of them render.
  it('mounts exactly one sonner Toaster, bottom-right with a close button', async () => {
    const tree = await RootLayout({ children: <div /> })
    const toasters = findAll(tree, (el) => el.type === Toaster)
    expect(toasters).toHaveLength(1)
    expect((toasters[0].props as any).position).toBe('bottom-right')
    expect((toasters[0].props as any).closeButton).toBe(true)
  })

  // R6.10 (SECURITY_PLAN S9): the theme's inline script carries this request's nonce, or the CSP would block it.
  it("gives the theme's inline script this request's nonce", async () => {
    const tree = await RootLayout({ children: <div /> })
    const themes = findAll(tree, (el) => el.type === ThemeProvider)
    expect(themes).toHaveLength(1)
    expect((themes[0].props as any).nonce).toBe('nonce-for-this-request')
  })
})
