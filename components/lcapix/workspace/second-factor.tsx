'use client'
// Your second factor (doc 15 R6.11; SECURITY_PLAN S5, S6; S-D3), on the Security page and, when your company asks for
// one and you have none, in place of every /w screen except Your account (FactorFirst).
//
//  - An authenticator app: the QR code (drawn here, lib/auth/qr.ts: no image leaves the page) and the key typed out,
//    then the app's first code. Ten recovery codes, shown once, with Copy and Download.
//  - Passkeys: a name, then the browser's own prompt (navigator.credentials.create).
//  - Remove one, or make new recovery codes: the password again (or, for a Google account, a recent sign-in).
// Nothing is saved by Enter: each change has its own button.
import { useCallback, useEffect, useId, useMemo, useState } from 'react'
import { apiRequest } from '@/lib/api-client'
import { encodeQr, qrPath } from '@/lib/auth/qr'
import { createPasskey, passkeyProblem, passkeysWork } from '@/lib/auth/webauthn-browser'
import { Button, Callout, Card, ConfirmDialog, ErrorCard, SectionLabel } from '@/components/lcapix/ds'
import { ConfirmYou } from '@/components/lcapix/auth/confirm-you'
import { SECURITY_CHANGED } from './security-log'

const ERR = { color: 'var(--ds-danger, #b42318)', margin: '8px 0 0' }
const MUTED = { color: 'var(--text-tertiary)', fontSize: 13 }

type Factor = { id: number; kind: 'app' | 'passkey'; label: string; created_at: string; last_used_at: string | null; disabled: boolean }
export type FactorStatus = {
  factors: Factor[]
  has: boolean
  recovery_left: number
  signs_in_with: 'password' | 'google'
  signed_in_recently: boolean
  company: { name: string; role: string; rule: boolean; asks_you: boolean } | null
  password_minimum: number
}

async function send(url: string, method: string, body?: unknown) {
  const res = await apiRequest(url, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw Object.assign(new Error(data.error || 'That did not work. Try again.'), { code: data.code as string | undefined })
  return data
}

/** GET /api/auth/second-factor, with a reload. */
export function useFactorStatus() {
  const [status, setStatus] = useState<FactorStatus | null>(null)
  const [error, setError] = useState<string | null>(null)
  const load = useCallback(() => {
    setError(null)
    apiRequest('/api/auth/second-factor')
      .then(async (r) => {
        const b = await r.json().catch(() => ({}))
        if (!r.ok) throw new Error(b?.error ?? 'Could not read your second factors')
        setStatus(b as FactorStatus)
      })
      .catch((e) => setError(e.message))
  }, [])
  useEffect(load, [load])
  return { status, error, load }
}

/** The otpauth address as a QR code an authenticator app can scan. */
export function QrCode({ text, label }: { text: string; label: string }) {
  // A very long email can make the address too long for a version-10 code: the key, typed, still works.
  const code = useMemo(() => { try { return encodeQr(text) } catch { return null } }, [text])
  if (!code) return <p style={MUTED}>Your email is too long for a QR code here: type the key into the app instead.</p>
  const size = code.size + 8
  return (
    <svg role="img" aria-label={label} viewBox={`0 0 ${size} ${size}`} width={200} height={200} shapeRendering="crispEdges" style={{ background: '#fff', borderRadius: 4 }}>
      <path d={qrPath(code)} fill="#000" />
    </svg>
  )
}

/** Ten recovery codes, shown once: copy or download them, and say they are kept before going on. */
export function RecoveryCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  const [kept, setKept] = useState(false)
  const [copied, setCopied] = useState(false)
  const text = `LCAPIX recovery codes (each works once)\n\n${codes.join('\n')}\n`
  const download = () => {
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }))
    const a = document.createElement('a')
    a.href = url
    a.download = 'lcapix-recovery-codes.txt'
    a.click()
    URL.revokeObjectURL(url)
  }
  return (
    <div>
      <p style={{ margin: '0 0 8px' }}>
        <strong>Your recovery codes.</strong> If you lose your phone or passkey, one of these signs you in instead. Each works once. This is the only
        time they are shown: keep them somewhere safe, away from your password.
      </p>
      <ol aria-label="Recovery codes" style={{ columns: 2, fontFamily: 'var(--ds-mono, monospace)', margin: '8px 0', paddingLeft: 24 }}>
        {codes.map((c) => (
          <li key={c}>{c}</li>
        ))}
      </ol>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', margin: '8px 0' }}>
        <Button onClick={() => navigator.clipboard?.writeText(text).then(() => setCopied(true)).catch(() => {})}>{copied ? 'Copied' : 'Copy'}</Button>
        <Button onClick={download}>Download</Button>
      </div>
      <label style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '8px 0' }}>
        <input type="checkbox" checked={kept} onChange={(e) => setKept(e.target.checked)} />
        I have kept these codes somewhere safe.
      </label>
      <Button variant="primary" disabled={!kept} disabledReason="Keep the codes first" onClick={onDone}>
        Done
      </Button>
    </div>
  )
}

/** A password field when the sign-in is older than 10 minutes (adding a factor asks then). */
function NeedsYou({ status, value, onChange }: { status: FactorStatus; value: string; onChange: (v: string) => void }) {
  const id = useId()
  if (status.signed_in_recently) return null
  return <ConfirmYou google={status.signs_in_with === 'google'} id={id} value={value} onChange={onChange} />
}

/** Set up (or replace) the authenticator app: QR and key, then its first code; recovery codes the first time. */
export function AppSetup({ status, onDone, onCancel }: { status: FactorStatus; onDone: () => void; onCancel?: () => void }) {
  const [password, setPassword] = useState('')
  const [shown, setShown] = useState<{ key: string; uri: string } | null>(null)
  const [code, setCode] = useState('')
  const [codes, setCodes] = useState<string[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const codeId = useId()

  const start = async () => {
    setBusy(true)
    setError(null)
    try {
      setShown(await send('/api/auth/second-factor/app', 'POST', status.signed_in_recently ? {} : { password }))
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const confirm = async () => {
    setBusy(true)
    setError(null)
    try {
      const done = await send('/api/auth/second-factor/app/confirm', 'POST', { code })
      if (Array.isArray(done.recovery_codes)) setCodes(done.recovery_codes)
      else onDone()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  if (codes) return <RecoveryCodes codes={codes} onDone={onDone} />
  if (!shown) {
    return (
      <div>
        <p style={{ margin: '0 0 8px' }}>
          Use an authenticator app on your phone (Google Authenticator, Microsoft Authenticator, 1Password, Authy or any other that shows 6-digit codes).
        </p>
        <NeedsYou status={status} value={password} onChange={setPassword} />
        {error && <p role="alert" style={ERR}>{error}</p>}
        <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
          <Button variant="primary" busy={busy} onClick={start}>
            Show the QR code
          </Button>
          {onCancel && <Button onClick={onCancel}>Cancel</Button>}
        </div>
      </div>
    )
  }
  return (
    <div>
      <p style={{ margin: '0 0 8px' }}>Scan this with the app, or type the key into it by hand. Then type the 6-digit code it shows.</p>
      <div style={{ display: 'flex', gap: 24, flexWrap: 'wrap', alignItems: 'flex-start' }}>
        <QrCode text={shown.uri} label="QR code for your authenticator app" />
        <div style={{ minWidth: 220 }}>
          <p className="ds-label" style={{ margin: 0 }}>Key</p>
          <p style={{ fontFamily: 'var(--ds-mono, monospace)', margin: '4px 0 12px', wordBreak: 'break-word' }} aria-label="Key for your authenticator app">
            {shown.key}
          </p>
          <label className="ds-label" htmlFor={codeId}>Code from the app</label>
          <input
            id={codeId}
            className="ds-input"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={9}
            value={code}
            onChange={(e) => setCode(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault() }}
          />
          {error && <p role="alert" style={ERR}>{error}</p>}
          <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
            <Button variant="primary" busy={busy} onClick={confirm} disabled={!code.trim()} disabledReason="Type the code first">
              Confirm
            </Button>
            {onCancel && <Button onClick={onCancel}>Cancel</Button>}
          </div>
        </div>
      </div>
    </div>
  )
}

/** Add a passkey: a name, then the browser's prompt. Recovery codes when it is the first factor. */
export function PasskeyAdd({ status, onDone, onCancel }: { status: FactorStatus; onDone: () => void; onCancel?: () => void }) {
  const [password, setPassword] = useState('')
  const [label, setLabel] = useState('')
  const [codes, setCodes] = useState<string[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const labelId = useId()
  const add = async () => {
    setBusy(true)
    setError(null)
    try {
      const options = await send('/api/auth/second-factor/passkey/options', 'POST', status.signed_in_recently ? {} : { password })
      let credential
      try {
        credential = await createPasskey(options)
      } catch (e) {
        throw new Error(passkeyProblem(e))
      }
      const done = await send('/api/auth/second-factor/passkey', 'POST', { label: label.trim(), credential })
      if (Array.isArray(done.recovery_codes)) setCodes(done.recovery_codes)
      else onDone()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  if (codes) return <RecoveryCodes codes={codes} onDone={onDone} />
  if (!passkeysWork()) return <Callout tone="info">This browser cannot make passkeys. Use an authenticator app instead.</Callout>
  return (
    <div>
      <p style={{ margin: '0 0 8px' }}>A passkey lives in this device (its fingerprint or face unlock, or a security key). Give it a name you will recognise.</p>
      <label className="ds-label" htmlFor={labelId}>Name</label>
      <input
        id={labelId}
        className="ds-input"
        maxLength={60}
        placeholder="Work laptop"
        value={label}
        onChange={(e) => setLabel(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault() }}
      />
      <NeedsYou status={status} value={password} onChange={setPassword} />
      {error && <p role="alert" style={ERR}>{error}</p>}
      <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
        <Button variant="primary" busy={busy} onClick={add} disabled={!label.trim()} disabledReason="Name it first">
          Add the passkey
        </Button>
        {onCancel && <Button onClick={onCancel}>Cancel</Button>}
      </div>
    </div>
  )
}

/** In place of every /w screen (except Your account) while the company asks you for a second factor and you have none. */
export function FactorFirst({ status, onDone }: { status: FactorStatus; onDone: () => void }) {
  const [how, setHow] = useState<'app' | 'passkey'>('app')
  return (
    <div className="ds-content ds-pad" style={{ maxWidth: 720 }}>
      <h1 className="rn-title" style={{ marginBottom: 8 }}>Set up a second factor</h1>
      <p style={{ margin: '0 0 16px' }}>
        {status.company?.name ?? 'Your company'} asks its owners, admins and accountants for a second factor before the books open: something you have,
        on top of your password, so a stolen password alone cannot open them. It takes a minute, once.
      </p>
      <Card>
        <div role="tablist" aria-label="How" style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
          <Button variant={how === 'app' ? 'primary' : 'secondary'} role="tab" aria-selected={how === 'app'} onClick={() => setHow('app')}>
            Authenticator app
          </Button>
          <Button variant={how === 'passkey' ? 'primary' : 'secondary'} role="tab" aria-selected={how === 'passkey'} onClick={() => setHow('passkey')}>
            Passkey
          </Button>
        </div>
        {how === 'app' ? <AppSetup status={status} onDone={onDone} /> : <PasskeyAdd status={status} onDone={onDone} />}
      </Card>
    </div>
  )
}

const when = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString('en-US', { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'never'

/** The Security page's part: what you have, and the changes to it. */
export function SecondFactorSection() {
  const { status, error, load } = useFactorStatus()
  const [adding, setAdding] = useState<null | 'app' | 'passkey'>(null)
  const [removing, setRemoving] = useState<Factor | null>(null)
  const [renewing, setRenewing] = useState(false)
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [codes, setCodes] = useState<string[] | null>(null)
  if (error) return <ErrorCard title="Could not read your second factors" cause={error} onRetry={load} />
  if (!status) return <Card><p style={{ margin: 0 }}>Reading…</p></Card>
  const google = status.signs_in_with === 'google'
  const app = status.factors.find((f) => f.kind === 'app')
  const passkeys = status.factors.filter((f) => f.kind === 'passkey')
  const close = () => { setRemoving(null); setRenewing(false); setPassword(''); setProblem(null) }
  // Each change is in the security log below, which reads again.
  const changed = () => window.dispatchEvent(new Event(SECURITY_CHANGED))
  const done = () => { setAdding(null); load(); changed() }
  const remove = async () => {
    if (!removing) return
    setBusy(true)
    setProblem(null)
    try {
      await send(`/api/auth/second-factor/${removing.id}`, 'DELETE', google ? {} : { password })
      close()
      load()
      changed()
    } catch (e) {
      setProblem((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const renew = async () => {
    setBusy(true)
    setProblem(null)
    try {
      const made = await send('/api/auth/second-factor/recovery-codes', 'POST', google ? {} : { password })
      close()
      setCodes(made.recovery_codes)
      changed()
    } catch (e) {
      setProblem((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <Card as="section">
        <SectionLabel as="h2">Second factor</SectionLabel>
        <p style={{ margin: '0 0 12px' }}>
          {status.has
            ? 'Signing in asks for your password and then a code from your app, a passkey, or a recovery code.'
            : status.company?.asks_you
              ? `${status.company.name} asks owners, admins and accountants for one: set one up to open the books.`
              : 'Signing in asks for your password only. Add an authenticator app or a passkey so a stolen password alone cannot sign in.'}
        </p>
        {!status.has && status.password_minimum > 8 && (
          <Callout tone="info">Without a second factor, a new password needs at least {status.password_minimum} characters.</Callout>
        )}

        {codes ? (
          <RecoveryCodes codes={codes} onDone={() => { setCodes(null); load() }} />
        ) : adding === 'app' ? (
          <AppSetup status={status} onDone={done} onCancel={() => setAdding(null)} />
        ) : adding === 'passkey' ? (
          <PasskeyAdd status={status} onDone={done} onCancel={() => setAdding(null)} />
        ) : (
          <>
            <ul style={{ listStyle: 'none', padding: 0, margin: '0 0 12px' }} aria-label="Your second factors">
              {status.factors.map((f) => (
                <li key={f.id} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '8px 0', borderBottom: '1px solid var(--ds-line, #e5e5e5)' }}>
                  <span style={{ flex: 1 }}>
                    <strong>{f.kind === 'app' ? 'Authenticator app' : f.label}</strong>
                    {f.kind === 'passkey' ? ' (passkey)' : ''}
                    <br />
                    <span style={MUTED}>
                      Added {when(f.created_at)} · last used {when(f.last_used_at)}
                      {f.disabled ? ' · turned off after 100 wrong codes: set it up again' : ''}
                    </span>
                  </span>
                  <Button size="small" onClick={() => setRemoving(f)}>Remove</Button>
                </li>
              ))}
              {status.factors.length === 0 && <li style={{ padding: '8px 0' }}>None yet.</li>}
            </ul>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <Button variant={app ? 'secondary' : 'primary'} onClick={() => setAdding('app')}>
                {app ? 'Replace the authenticator app' : 'Set up an authenticator app'}
              </Button>
              <Button onClick={() => setAdding('passkey')}>{passkeys.length ? 'Add another passkey' : 'Add a passkey'}</Button>
              {status.has && <Button onClick={() => setRenewing(true)}>Make new recovery codes</Button>}
            </div>
            {status.has && (
              <p style={{ ...MUTED, margin: '12px 0 0' }}>
                {status.recovery_left} of 10 recovery codes left.{status.recovery_left <= 3 ? ' Make new ones soon.' : ''}
              </p>
            )}
          </>
        )}
      </Card>
      <ConfirmDialog
        open={!!removing}
        title={removing ? `Remove ${removing.kind === 'app' ? 'the authenticator app' : removing.label}` : 'Remove'}
        consequence={
          problem ??
          (status.factors.filter((f) => !f.disabled).length <= 1
            ? 'It is your last second factor: signing in will ask for your password only, and your recovery codes stop working.'
            : 'Signing in will no longer accept it.')
        }
        confirmLabel="Remove"
        busy={busy}
        onConfirm={remove}
        onCancel={close}
      >
        <ConfirmYou google={google} id="factor-remove-password" value={password} onChange={setPassword} />
      </ConfirmDialog>
      <ConfirmDialog
        open={renewing}
        title="Make new recovery codes"
        consequence={problem ?? 'Ten new codes, shown once. The ones you have now stop working.'}
        confirmLabel="Make new codes"
        danger={false}
        role="dialog"
        busy={busy}
        onConfirm={renew}
        onCancel={close}
      >
        <ConfirmYou google={google} id="factor-renew-password" value={password} onChange={setPassword} />
      </ConfirmDialog>
    </>
  )
}
