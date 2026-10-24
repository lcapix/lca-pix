import { randomBytes } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { keyRing, needsReseal, openSecret, sealSecret, SecretsError } from '@/lib/secrets'

const k = () => randomBytes(32).toString('base64')

describe('secrets at rest', () => {
  const a = k()
  const b = k()
  const ring = keyRing(`a:${a}`)

  it('seals and opens for the same context, and the sealed text holds no part of the secret', () => {
    const token = 'access-sandbox-0123456789abcdef'
    const sealed = sealSecret(token, 'org:1/connector:2', ring)
    expect(sealed.startsWith('v1.a.')).toBe(true)
    expect(sealed).not.toContain(token)
    expect(sealed).not.toContain(Buffer.from(token).toString('base64url'))
    expect(openSecret(sealed, 'org:1/connector:2', ring)).toBe(token)
    expect(sealSecret(token, 'org:1/connector:2', ring)).not.toBe(sealed)
  })

  it('refuses a secret moved to another record, or changed', () => {
    const sealed = sealSecret('t', 'org:1/connector:2', ring)
    expect(() => openSecret(sealed, 'org:9/connector:2', ring)).toThrow(SecretsError)
    const parts = sealed.split('.')
    const ct = Buffer.from(parts[4], 'base64url')
    ct[0] ^= 1
    expect(() => openSecret([...parts.slice(0, 4), ct.toString('base64url')].join('.'), 'org:1/connector:2', ring)).toThrow(SecretsError)
    expect(() => openSecret('plain-token', 'org:1/connector:2', ring)).toThrow('Not a sealed secret.')
  })

  it('rotates: the new key seals, the old still opens until it is dropped', () => {
    const old = sealSecret('t', 'c', ring)
    const both = keyRing(`b:${b},a:${a}`)
    expect(openSecret(old, 'c', both)).toBe('t')
    expect(needsReseal(old, both)).toBe(true)
    const resealed = sealSecret(openSecret(old, 'c', both), 'c', both)
    expect(needsReseal(resealed, both)).toBe(false)
    expect(() => openSecret(old, 'c', keyRing(`b:${b}`))).toThrow('no longer in LCAPIX_SECRET_KEYS')
  })

  it('refuses a missing or malformed key ring', () => {
    expect(() => keyRing('')).toThrow('not set')
    expect(() => keyRing('a:short')).toThrow('not 32 bytes')
    expect(() => keyRing(`a:${a},a:${b}`)).toThrow('twice')
    expect(() => keyRing(a)).toThrow('id:base64key')
  })
})
