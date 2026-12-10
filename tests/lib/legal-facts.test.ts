// The legal pages (doc 15 R6.12): the outside AI services they list follow the settings that switch them on, and the
// claims found false at R6.12 do not come back.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { outsideAi } from '@/app/legal/facts'

const page = (name: string) => readFileSync(path.join(__dirname, '../../app/legal', name, 'page.tsx'), 'utf8')

describe('the legal pages', () => {
  it('list an outside AI service exactly when its setting is on', () => {
    expect(outsideAi({})).toEqual([])
    expect(outsideAi({ ANTHROPIC_API_KEY: ' ' }).map((s) => s.name)).toEqual([])
    expect(outsideAi({ ANTHROPIC_API_KEY: 'placeholder' }).map((s) => s.name)).toEqual(['Anthropic'])
    expect(outsideAi({ HF_TOKEN: 'placeholder' }).map((s) => s.name)).toEqual(['Hugging Face'])
    expect(outsideAi({ ANTHROPIC_API_KEY: 'p', HF_TOKEN: 'p' }).map((s) => s.name)).toEqual(['Anthropic', 'Hugging Face'])
  })

  it('no longer say what R6.12 found false', () => {
    const all = ['privacy', 'security', 'terms'].map(page).join('\n')
    for (const gone of [/Vercel/, /\bAWS\b/, /telemetry/i, /analytics to prioritize/i, /nonce is not in place/, /cannot be changed from the\s+application/, /90 days after\s+cancellation/, /Settings →/]) {
      expect(all, String(gone)).not.toMatch(gone)
    }
  })

  it('read the settings at request time, so the list cannot go stale in a build', () => {
    for (const name of ['privacy', 'security']) expect(page(name)).toMatch(/export const dynamic = 'force-dynamic'/)
  })
})
