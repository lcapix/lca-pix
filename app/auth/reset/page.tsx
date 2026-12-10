"use client"

// Choose a new password (doc 15 R6.5, gap 6): the page the reset email links to. The token is read from the address
// and taken out of it at once. Afterwards every session is signed out and the person logs in with the new password
// (no session opens here, so a reset never skips a sign-in step).

import type React from "react"
import { useEffect, useState } from "react"
import Link from "next/link"
import { EduAuthShell, EyeIcon, FieldError } from "@/components/lcapix/auth/edu-auth-shell"
import { ErrorCard } from "@/components/lcapix/ds"
import { PASSWORD_HINT, passwordProblem } from "@/lib/password-rule"

export default function ResetPasswordPage() {
  const [token, setToken] = useState<string | null>(null)
  const [read, setRead] = useState(false)
  const [password, setPassword] = useState("")
  const [showPassword, setShowPassword] = useState(false)
  const [errors, setErrors] = useState<{ password?: string; general?: string }>({})
  const [dead, setDead] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const [isLoading, setIsLoading] = useState(false)

  useEffect(() => {
    const url = new URL(window.location.href)
    setToken(url.searchParams.get("token"))
    setRead(true)
    url.searchParams.delete("token")
    window.history.replaceState({}, "", url.toString())
  }, [])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const problem = passwordProblem(password)
    if (problem) {
      setErrors({ password: problem })
      return
    }
    setIsLoading(true)
    setErrors({})
    try {
      const response = await fetch("/api/auth/password/reset", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, password }),
      }).catch(() => {
        throw new Error("We could not reach LCAPIX. Check your connection and try again.")
      })
      const data = await response.json().catch(() => ({}))
      if (response.status === 400 && data.code === "link_dead") {
        setDead(data.error)
        return
      }
      if (response.status === 400 && data.field === "password") {
        setErrors({ password: data.error })
        return
      }
      if (!response.ok) throw new Error(data.error || "The password was not changed.")
      // Signed out everywhere, this browser included.
      localStorage.removeItem("auth_token")
      localStorage.removeItem("user")
      setDone(data.message)
    } catch (error) {
      setErrors({ general: error instanceof Error ? error.message : "The password was not changed. Try again." })
    } finally {
      setIsLoading(false)
    }
  }

  let body: React.ReactNode
  if (done) {
    body = (
      <>
        <p className="edu-sub" role="status">{done}</p>
        <Link href="/auth/login" className="edu-submit" style={{ display: "inline-flex", justifyContent: "center", textDecoration: "none" }}>
          Log in
        </Link>
      </>
    )
  } else if (read && !token) {
    body = <ErrorCard title="This page opens from your email" cause="Open the link in the reset email, or ask for a new one." />
  } else if (dead) {
    body = <ErrorCard title="This link no longer works" cause={dead} />
  } else {
    body = (
      <form onSubmit={handleSubmit} noValidate>
        <div className="edu-field">
          <label htmlFor="password">New password</label>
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
            <span id="password-hint" className="edu-hint">{PASSWORD_HINT}</span>
          )}
        </div>
        {errors.general && <FieldError id="general-error">{errors.general}</FieldError>}
        <button type="submit" className="edu-submit" disabled={isLoading || !read} aria-busy={isLoading || undefined} style={{ marginTop: 8 }}>
          {isLoading && <span className="ds-spinner" aria-hidden />}
          {isLoading ? "Saving…" : "Save the new password"}
        </button>
      </form>
    )
  }

  return (
    <EduAuthShell pane="account">
      <p className="edu-eyebrow">Reset your password</p>
      <h1 className="edu-h1">{done ? "Password changed" : "Choose a new password"}</h1>
      {body}
      {(dead || (read && !token)) && (
        <p className="edu-foot">
          <Link href="/auth/forgot" className="ds-link" style={{ fontWeight: 600 }}>
            Ask for a new link
          </Link>
        </p>
      )}
    </EduAuthShell>
  )
}
