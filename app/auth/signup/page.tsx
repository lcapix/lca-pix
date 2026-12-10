"use client"

// Sign-up (F1.2): Continue with Google first, then name, email and password,
// and the Terms line. Errors sit on
// the line they belong to, never in a toast; the server's wording is neutral
// (it never says whether an email has an account). Then (R6.5) "check your
// email": the account opens from the emailed link (/auth/verify), then About you.
// The password rule is the one the server applies (lib/password-rule.ts); the
// common-password list is the server's, shown on the field when it refuses.

import type React from "react"
import { useState } from "react"
import Link from "next/link"
import { PASSWORD_HINT, passwordProblem } from "@/lib/password-rule"
import { EduAuthShell, EyeIcon, FieldError, GoogleMark } from "@/components/lcapix/auth/edu-auth-shell"

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export default function SignupPage() {
  const [fullName, setFullName] = useState("")
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [showPassword, setShowPassword] = useState(false)
  const [errors, setErrors] = useState<{ email?: string; password?: string; general?: string }>({})
  const [isLoading, setIsLoading] = useState(false)
  // Set once the server has taken the sign-up: the page then says to check the email.
  const [sentTo, setSentTo] = useState<string | null>(null)
  const [sentAgain, setSentAgain] = useState(false)

  const validate = () => {
    const next: typeof errors = {}
    if (!email) next.email = "Enter your email."
    else if (!EMAIL_RE.test(email)) next.email = "Enter an email like you@company.com."
    const problem = passwordProblem(password, { email })
    if (problem) next.password = problem
    setErrors(next)
    return Object.keys(next).length === 0
  }

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault()
    if (!validate()) return
    setIsLoading(true)
    setErrors({})
    try {
      // The server derives a unique username from the email; the name typed
      // here is the person's full name.
      // A fetch that cannot reach the server rejects with browser-specific text
      // ("Failed to fetch", "NetworkError when ...", "Load failed"); say it plainly.
      const response = await fetch("/api/auth/signup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ full_name: fullName.trim(), email, password }),
      }).catch(() => {
        throw new Error("We could not reach LCAPIX. Check your connection and try again.")
      })
      const data = await response.json().catch(() => ({}))
      if (response.status === 400 && (data.field === "password" || data.field === "email")) {
        setErrors({ [data.field]: data.error })
        return
      }
      if (!response.ok) throw new Error(data.error || "The account was not created.")
      // The same answer whether or not the email has an account: check the email.
      setSentAgain(sentTo !== null)
      setSentTo(email.trim())
    } catch (error) {
      setErrors({ general: error instanceof Error ? error.message : "The account was not created. Try again." })
    } finally {
      setIsLoading(false)
    }
  }

  const form = (
    <>
      <p className="edu-eyebrow">Get started</p>
      <h1 className="edu-h1">Create your account</h1>
      <p className="edu-sub">Use your work email, or Google.</p>

      {/* The first Tab stop (acceptance check 10). The server route owns the OAuth handshake. */}
      <button type="button" className="edu-google" onClick={() => (window.location.href = "/api/auth/google")} disabled={isLoading}>
        <GoogleMark />
        Continue with Google
      </button>
      <div className="edu-or">or with email</div>

      <form onSubmit={handleSubmit} noValidate>
        <div className="edu-field">
          <label htmlFor="fullName">Your name</label>
          <input id="fullName" className="edu-input" type="text" autoComplete="name" placeholder="Your full name" value={fullName} onChange={(e) => setFullName(e.target.value)} />
        </div>
        <div className="edu-field">
          <label htmlFor="email">Email</label>
          <input
            id="email"
            className="edu-input"
            type="email"
            autoComplete="email"
            placeholder="you@company.com"
            value={email}
            aria-invalid={!!errors.email || undefined}
            aria-describedby={errors.email ? "email-error" : undefined}
            onChange={(e) => setEmail(e.target.value)}
          />
          {errors.email && <FieldError id="email-error">{errors.email}</FieldError>}
        </div>
        <div className="edu-field">
          <label htmlFor="password">Password</label>
          <div className="edu-pass">
            <input
              id="password"
              className="edu-input"
              type={showPassword ? "text" : "password"}
              autoComplete="new-password"
              value={password}
              aria-invalid={!!errors.password || undefined}
              aria-describedby={errors.password ? "password-error" : "password-hint"}
              onChange={(e) => setPassword(e.target.value)}
            />
            <button type="button" onClick={() => setShowPassword((s) => !s)} aria-label={showPassword ? "Hide password" : "Show password"} aria-pressed={showPassword}>
              <EyeIcon open={!showPassword} />
            </button>
          </div>
          {errors.password ? (
            <FieldError id="password-error">{errors.password}</FieldError>
          ) : (
            <span id="password-hint" className="edu-hint">
              {PASSWORD_HINT}
            </span>
          )}
        </div>
        {errors.general && <FieldError id="general-error">{errors.general}</FieldError>}
        <button type="submit" className="edu-submit" disabled={isLoading} aria-busy={isLoading || undefined} style={{ marginTop: 8 }}>
          {isLoading && <span className="ds-spinner" aria-hidden />}
          {isLoading ? "Creating your account…" : "Create account"}
        </button>
      </form>

      <p className="edu-foot" style={{ fontSize: 14 }}>
        By creating an account you agree to the{" "}
        <Link href="/legal/terms" className="ds-link">
          Terms
        </Link>{" "}
        and{" "}
        <Link href="/legal/privacy" className="ds-link">
          Privacy
        </Link>
      </p>
      <p className="edu-foot">
        Already have an account?{" "}
        <Link href="/auth/login" className="ds-link" style={{ fontWeight: 600 }}>
          Log in
        </Link>
      </p>
    </>
  )

  const sent = sentTo && (
    <>
      <p className="edu-eyebrow">Almost there</p>
      <h1 className="edu-h1">Check your email</h1>
      <p className="edu-sub" role="status">
        We sent a link to <strong>{sentTo}</strong>. Open it and type the password you just chose to finish creating your
        account. The link works once, for 24 hours. If this email already has an account, we sent the way to log in instead.
      </p>
      {sentAgain && <p className="edu-hint" role="status">Sent again. Use the newest email: it replaces the earlier link.</p>}
      {errors.general && <FieldError id="general-error">{errors.general}</FieldError>}
      <button type="button" className="edu-submit" disabled={isLoading} aria-busy={isLoading || undefined} style={{ marginTop: 8 }} onClick={() => handleSubmit()}>
        {isLoading && <span className="ds-spinner" aria-hidden />}
        {isLoading ? "Sending…" : "Send the link again"}
      </button>
      <p className="edu-foot">
        Wrong email?{" "}
        <button type="button" className="ds-link" style={{ fontWeight: 600 }} onClick={() => { setSentTo(null); setSentAgain(false); setErrors({}) }}>
          Start again
        </button>
      </p>
      <p className="edu-foot">
        Already confirmed?{" "}
        <Link href="/auth/login" className="ds-link" style={{ fontWeight: 600 }}>
          Log in
        </Link>
      </p>
    </>
  )

  return <EduAuthShell pane="account">{sent || form}</EduAuthShell>
}
