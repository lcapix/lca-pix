"use client"
// The second half of signing in (doc 15 R6.11, SECURITY_PLAN S5, S6): after the right password (or Google), a code
// from the authenticator app, a passkey, or a recovery code. The ticket the first step gave lasts 5 minutes; this form
// sends it with the answer to POST /api/auth/second-step, whose answer sets the session cookie.
import type React from "react"
import { useState } from "react"
import { FieldError } from "@/components/lcapix/auth/edu-auth-shell"
import { passkeyProblem, passkeysWork, signWithPasskey } from "@/lib/auth/webauthn-browser"

export type SecondStepAsk = {
  second_step: true
  ticket: string
  methods: ("app" | "passkey" | "recovery")[]
  passkey?: { challenge: string; rpId: string; allowCredentials: { type: "public-key"; id: string }[]; timeout: number; userVerification: UserVerificationRequirement }
}

export type SignedIn = { user: { id: number; username: string | null; email: string; account_type: string } }

export function SecondStep({ ask, onDone, onRestart }: { ask: SecondStepAsk; onDone: (data: SignedIn) => void; onRestart: () => void }) {
  const hasApp = ask.methods.includes("app")
  const hasPasskey = ask.methods.includes("passkey") && !!ask.passkey
  const hasRecovery = ask.methods.includes("recovery")
  const [mode, setMode] = useState<"app" | "recovery">(hasApp ? "app" : "recovery")
  const [code, setCode] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [dead, setDead] = useState(false)
  const [busy, setBusy] = useState<null | "code" | "passkey">(null)

  const send = async (answer: Record<string, unknown>, kind: "code" | "passkey") => {
    setBusy(kind)
    setError(null)
    try {
      const res = await fetch("/api/auth/second-step", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ ticket: ask.ticket, ...answer }),
      }).catch(() => {
        throw new Error("We could not reach LCAPIX. Check your connection and try again.")
      })
      const data = await res.json().catch(() => ({}))
      if (res.ok && data.user) return onDone(data as SignedIn)
      if (data.code === "ticket_dead") setDead(true)
      setError(data.error || "That did not work. Try again.")
    } catch (e) {
      setError(e instanceof Error ? e.message : "That did not work. Try again.")
    } finally {
      setBusy(null)
    }
  }

  const submitCode = (e: React.FormEvent) => {
    e.preventDefault()
    if (!code.trim()) {
      setError(mode === "app" ? "Type the 6 digits your authenticator app shows." : "Type one of your recovery codes.")
      return
    }
    void send(mode === "app" ? { code } : { recovery_code: code }, "code")
  }

  const withPasskey = async () => {
    if (!ask.passkey) return
    setError(null)
    let credential
    try {
      setBusy("passkey")
      credential = await signWithPasskey(ask.passkey)
    } catch (e) {
      setBusy(null)
      setError(passkeyProblem(e))
      return
    }
    await send({ passkey: credential }, "passkey")
  }

  if (dead) {
    return (
      <>
        <p className="edu-eyebrow">One more step</p>
        <h1 className="edu-h1">Sign in again</h1>
        <p className="edu-sub">{error}</p>
        <button type="button" className="edu-submit" onClick={onRestart}>
          Back to sign in
        </button>
      </>
    )
  }

  return (
    <>
      <p className="edu-eyebrow">One more step</p>
      <h1 className="edu-h1">Confirm it is you</h1>
      <p className="edu-sub">
        {mode === "app"
          ? "Type the 6-digit code your authenticator app shows for LCAPIX now."
          : "Type one of the recovery codes you saved when you set up your second factor. Each works once."}
      </p>

      {hasPasskey && (
        <>
          <button type="button" className="edu-google" onClick={withPasskey} disabled={!!busy || !passkeysWork()} aria-busy={busy === "passkey" || undefined}>
            {busy === "passkey" && <span className="ds-spinner" aria-hidden />}
            Use a passkey
          </button>
          {(hasApp || hasRecovery) && <div className="edu-or">or with a code</div>}
        </>
      )}

      {(hasApp || hasRecovery) && (
        <form onSubmit={submitCode} noValidate>
          <div className="edu-field">
            <label htmlFor="second-code">{mode === "app" ? "Code from your authenticator app" : "Recovery code"}</label>
            <input
              id="second-code"
              className="edu-input"
              type="text"
              inputMode={mode === "app" ? "numeric" : "text"}
              autoComplete="one-time-code"
              autoCapitalize="characters"
              spellCheck={false}
              maxLength={mode === "app" ? 9 : 40}
              value={code}
              aria-invalid={!!error || undefined}
              aria-describedby={error ? "second-error" : undefined}
              onChange={(e) => setCode(e.target.value)}
            />
          </div>
          {error && <FieldError id="second-error">{error}</FieldError>}
          <button type="submit" className="edu-submit" disabled={!!busy} aria-busy={busy === "code" || undefined} style={{ marginTop: 8 }}>
            {busy === "code" && <span className="ds-spinner" aria-hidden />}
            {busy === "code" ? "Checking…" : "Confirm"}
          </button>
        </form>
      )}
      {!hasApp && !hasRecovery && error && <FieldError id="second-error">{error}</FieldError>}

      <p className="edu-foot">
        {hasApp && hasRecovery && (
          <button
            type="button"
            className="ds-link"
            style={{ fontWeight: 600, background: "none", border: 0, padding: 0, cursor: "pointer" }}
            onClick={() => {
              setMode(mode === "app" ? "recovery" : "app")
              setCode("")
              setError(null)
            }}
          >
            {mode === "app" ? "Use a recovery code instead" : "Use a code from the app instead"}
          </button>
        )}
        {hasApp && hasRecovery && " · "}
        <button type="button" className="ds-link" style={{ fontWeight: 600, background: "none", border: 0, padding: 0, cursor: "pointer" }} onClick={onRestart}>
          Start again
        </button>
      </p>
    </>
  )
}
