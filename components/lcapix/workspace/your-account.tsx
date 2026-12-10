'use client'

// Your account (doc 15 R6.5), from the account menu: what /profile held, in the workspace, plus the password.
// - About you: full name and country; your work: company, role, primary use case (GET/PUT /api/auth/profile, the
//   same fields and checks /profile had; Save is a button, Enter never saves).
// - How you sign in: email, username, member since; the password change (current password required; every other
//   session signs out) for a password account, or a line saying it signs in with Google.
// - A link to your security log.
import { useEffect, useMemo, useState, type KeyboardEvent } from 'react'
import Link from 'next/link'
import { ApiError, apiGet, apiRequest } from '@/lib/api-client'
import { useAuthStore } from '@/lib/store'
import { useShellStore } from '@/lib/shell/use-shell'
import { PASSWORD_HINT, passwordProblem } from '@/lib/password-rule'
import { Button, Callout, Card, ErrorCard, KeyValue, SavedLine, SectionLabel } from '@/components/lcapix/ds'
import { HeadParts } from './head-slots'
import { PROFILE_CHANGED } from './ws'

export const USE_CASES = [
  { value: 'product', label: 'Product LCA' },
  { value: 'facility', label: 'Site / facility LCA' },
  { value: 'comparative', label: 'Comparative study' },
  { value: 'research', label: 'Research / academic' },
  { value: 'other', label: 'Other' },
]

export const COUNTRIES = [
  'United States', 'United Kingdom', 'Canada', 'Germany', 'France', 'Netherlands', 'Sweden', 'Denmark', 'Norway',
  'Finland', 'Switzerland', 'Spain', 'Italy', 'Australia', 'Japan', 'South Korea', 'Singapore', 'India', 'Brazil', 'Mexico',
]

type Profile = {
  email: string
  username: string
  fullName: string
  company: string
  role: string
  useCase: string
  country: string
  onboardedAt: string | null
  createdAt: string | null
  signsInWith: 'password' | 'google'
}
const FIELDS = ['fullName', 'company', 'role', 'useCase', 'country'] as const

// As the site step shows its errors (site-first.tsx).
const ERR = { color: 'var(--ds-danger, #b42318)', margin: 0 }
const MUTED = { color: 'var(--text-tertiary)', margin: 0 }
const noEnter = (e: KeyboardEvent) => { if (e.key === 'Enter') e.preventDefault() }
const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' }) : 'not recorded')

export function YourAccount() {
  const storeUser = useAuthStore((s) => s.user)
  const login = useAuthStore((s) => s.login)
  const [server, setServer] = useState<Profile | null>(null)
  const [draft, setDraft] = useState<Profile | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [errors, setErrors] = useState<{ fullName?: string; company?: string; general?: string }>({})

  const load = () => {
    setLoadError(null)
    apiGet<{ profile?: any }>('/api/auth/profile')
      .then((res) => {
        const p = res?.profile
        if (!p) throw new Error('The server did not send your account.')
        const snap: Profile = {
          email: p.email ?? '',
          username: p.username ?? '',
          fullName: p.fullName ?? '',
          company: p.company ?? '',
          role: p.role ?? '',
          useCase: p.useCase ?? '',
          country: p.country ?? '',
          onboardedAt: p.onboardedAt ?? null,
          createdAt: p.createdAt ?? null,
          signsInWith: p.signsInWith === 'google' ? 'google' : 'password',
        }
        setServer(snap)
        setDraft(snap)
      })
      .catch((err) => {
        // A 401 is already on its way to the login page.
        if (err instanceof ApiError && err.status === 401) return
        setLoadError(err instanceof Error ? err.message : 'Unknown error')
      })
  }
  useEffect(load, [])

  const dirty = useMemo(() => !!server && !!draft && FIELDS.some((k) => draft[k] !== server[k]), [draft, server])
  const set = (k: (typeof FIELDS)[number], v: string) => {
    setDraft((d) => (d ? { ...d, [k]: v } : d))
    setSaved(false)
    setErrors((e) => ({ ...e, [k]: undefined, general: undefined }))
  }

  const save = async () => {
    if (!draft) return
    const next: typeof errors = {}
    if (!draft.fullName.trim()) next.fullName = 'Enter your name.'
    if (!draft.company.trim()) next.company = 'Enter your company.'
    setErrors(next)
    if (Object.keys(next).length) return
    setSaving(true)
    try {
      const res = await apiRequest('/api/auth/profile', {
        method: 'PUT',
        body: JSON.stringify({
          fullName: draft.fullName.trim(),
          company: draft.company.trim(),
          role: draft.role.trim() || null,
          useCase: draft.useCase || null,
          country: draft.country.trim() || null,
        }),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(body?.error ?? 'Your account was not saved.')
      const kept = { ...draft, fullName: draft.fullName.trim(), company: draft.company.trim(), role: draft.role.trim(), country: draft.country.trim() }
      setServer(kept)
      setDraft(kept)
      setSaved(true)
      if (storeUser) login({ ...storeUser, name: kept.fullName })
      // The sidebars show the name: the shell's copy is read again, and the /w sidebar is told.
      void useShellStore.getState().refresh()
      window.dispatchEvent(new CustomEvent(PROFILE_CHANGED, { detail: { fullName: kept.fullName } }))
    } catch (err) {
      setErrors({ general: err instanceof Error ? err.message : 'Your account was not saved.' })
    } finally {
      setSaving(false)
    }
  }

  if (loadError) {
    return (
      <>
        <HeadParts title="Your account" />
        <ErrorCard title="Could not read your account" cause={loadError} onRetry={load} />
      </>
    )
  }
  if (!draft || !server) {
    return (
      <>
        <HeadParts title="Your account" />
        <Card><p style={MUTED} role="status">Reading your account…</p></Card>
      </>
    )
  }

  const input = (k: (typeof FIELDS)[number], label: string, placeholder: string, error?: string) => (
    <>
      <label className="ds-label" htmlFor={`acct-${k}`}>{label}</label>
      <input
        id={`acct-${k}`}
        className="ds-input"
        value={draft[k]}
        placeholder={placeholder}
        aria-invalid={!!error || undefined}
        onKeyDown={noEnter}
        onChange={(e) => set(k, e.target.value)}
      />
      {error && <p role="alert" style={ERR}>{error}</p>}
    </>
  )

  return (
    <>
      <HeadParts title="Your account" />
      <div style={{ display: 'grid', gap: 16, maxWidth: 760 }}>
        <Card as="section">
          <SectionLabel as="h2">About you</SectionLabel>
          <div style={{ display: 'grid', gap: 6, marginTop: 12 }}>
            {input('fullName', 'Full name', 'Jane Doe', errors.fullName)}
            <label className="ds-label" htmlFor="acct-country">Country</label>
            <select id="acct-country" className="ds-input" value={draft.country} onChange={(e) => set('country', e.target.value)}>
              <option value="">Choose a country…</option>
              {COUNTRIES.map((c) => <option key={c} value={c}>{c}</option>)}
              {draft.country && !COUNTRIES.includes(draft.country) && <option value={draft.country}>{draft.country}</option>}
            </select>
          </div>
          <SectionLabel as="h2">Your work</SectionLabel>
          <div style={{ display: 'grid', gap: 6, marginTop: 12 }}>
            {input('company', 'Company / organization', 'Acme Sustainability', errors.company)}
            {input('role', 'Role', 'e.g. Sustainability analyst')}
            <label className="ds-label" htmlFor="acct-useCase">Primary use case</label>
            <select id="acct-useCase" className="ds-input" value={draft.useCase} onChange={(e) => set('useCase', e.target.value)}>
              <option value="">Choose one…</option>
              {USE_CASES.map((u) => <option key={u.value} value={u.value}>{u.label}</option>)}
              {/* A value saved by an older version (lib/onboarding.ts LEGACY_USE_CASES) stays, as /profile kept it. */}
              {draft.useCase && !USE_CASES.some((u) => u.value === draft.useCase) && <option value={draft.useCase}>{draft.useCase}</option>}
            </select>
          </div>
          {errors.general && <p role="alert" style={ERR}>{errors.general}</p>}
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 16 }}>
            <Button variant="primary" busy={saving} disabled={!dirty} disabledReason={!dirty ? 'Nothing has changed yet.' : undefined} onClick={save}>
              Save
            </Button>
            {dirty && <Button onClick={() => { setDraft(server); setErrors({}) }}>Discard changes</Button>}
            {saved && !dirty && <SavedLine>Saved.</SavedLine>}
          </div>
        </Card>

        <Card as="section">
          <SectionLabel as="h2">How you sign in</SectionLabel>
          <div style={{ marginTop: 12 }}>
            <KeyValue
              rows={[
                ['Email', server.email || 'not recorded'],
                ['Username', server.username ? `@${server.username}` : 'not recorded'],
                ['Member since', day(server.onboardedAt ?? server.createdAt)],
                ['Signs in with', server.signsInWith === 'google' ? 'Google' : 'Email and password'],
              ]}
            />
          </div>
          {server.signsInWith === 'google' ? (
            <Callout tone="info">Your account signs in with Google, so it has no LCAPIX password. Google keeps that.</Callout>
          ) : (
            <ChangePassword email={server.email} />
          )}
          <p style={{ marginTop: 16 }}>
            <Link href="/w/account/security" className="ds-link">Your security log</Link>: sign-ins, sign-outs and password changes.
          </p>
        </Card>
      </div>
    </>
  )
}

function ChangePassword({ email }: { email: string }) {
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [show, setShow] = useState(false)
  const [busy, setBusy] = useState(false)
  const [errors, setErrors] = useState<{ current?: string; next?: string; general?: string }>({})
  const [done, setDone] = useState<string | null>(null)

  const change = async () => {
    const e: typeof errors = {}
    if (!current) e.current = 'Enter your current password.'
    const problem = passwordProblem(next, { email })
    if (problem) e.next = problem
    setErrors(e)
    setDone(null)
    if (Object.keys(e).length) return
    setBusy(true)
    try {
      const res = await apiRequest('/api/auth/password/change', {
        method: 'POST',
        body: JSON.stringify({ current_password: current, new_password: next }),
      })
      const body = await res.json().catch(() => ({}))
      if (res.status === 400 && body.field === 'current_password') return setErrors({ current: body.error })
      if (res.status === 400 && body.field === 'new_password') return setErrors({ next: body.error })
      if (!res.ok) throw new Error(body?.error ?? 'The password was not changed.')
      // This session carries on with the new token; the old one stopped working with the old password.
      localStorage.setItem('auth_token', body.token)
      setCurrent('')
      setNext('')
      const n = Number(body.sessions_ended ?? 0)
      setDone(n ? `Password changed. ${n} other session${n === 1 ? ' was' : 's were'} signed out.` : 'Password changed.')
    } catch (err) {
      setErrors({ general: err instanceof Error ? err.message : 'The password was not changed.' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div style={{ display: 'grid', gap: 6, marginTop: 16 }}>
      <SectionLabel as="h3">Change your password</SectionLabel>
      <label className="ds-label" htmlFor="acct-current">Current password</label>
      <input id="acct-current" className="ds-input" type={show ? 'text' : 'password'} autoComplete="current-password" value={current}
        aria-invalid={!!errors.current || undefined} onKeyDown={noEnter} onChange={(e) => { setCurrent(e.target.value); setErrors({}) }} />
      {errors.current && <p role="alert" style={ERR}>{errors.current}</p>}
      <label className="ds-label" htmlFor="acct-new">New password</label>
      <input id="acct-new" className="ds-input" type={show ? 'text' : 'password'} autoComplete="new-password" value={next}
        aria-invalid={!!errors.next || undefined} aria-describedby="acct-new-hint" onKeyDown={noEnter} onChange={(e) => { setNext(e.target.value); setErrors({}) }} />
      {errors.next ? <p role="alert" style={ERR}>{errors.next}</p> : <span id="acct-new-hint" style={MUTED}>{PASSWORD_HINT} Every other session signs out.</span>}
      <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} /> Show the passwords
      </label>
      {errors.general && <p role="alert" style={ERR}>{errors.general}</p>}
      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <Button variant="primary" busy={busy} onClick={change}>Change password</Button>
        {done && <SavedLine>{done}</SavedLine>}
      </div>
    </div>
  )
}
