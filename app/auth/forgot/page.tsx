"use client"

// Forgot your password (doc 15 R6.5, gap 6): the email, then the same answer whether or not it has an account.

import type React from "react"
import { useState } from "react"
import Link from "next/link"
import { EduAuthShell, FieldError } from "@/components/lcapix/auth/edu-auth-shell"

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("")
  const [errors, setErrors] = useState<{ email?: string; general?: string }>({})
  const [sent, setSent] = useState<string | null>(null)
  const [isLoading, setIsLoading] = useState(false)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setErrors({ email: "Enter an email like you@company.com." })
      return
    }
    setIsLoading(true)
    setErrors({})
    try {
      const response = await fetch("/api/auth/password/forgot", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim() }),
      }).catch(() => {
        throw new Error("We could not reach LCAPIX. Check your connection and try again.")
      })
      const data = await response.json().catch(() => ({}))
      if (response.status === 400 && data.field === "email") {
        setErrors({ email: data.error })
        return
      }
      if (!response.ok) throw new Error(data.error || "The link was not sent.")
      setSent(data.message)
    } catch (error) {
      setErrors({ general: error instanceof Error ? error.message : "The link was not sent. Try again." })
    } finally {
      setIsLoading(false)
    }
  }

  return (
    <EduAuthShell pane="account">
      <p className="edu-eyebrow">Forgot your password</p>
      <h1 className="edu-h1">{sent ? "Check your email" : "Get a link to choose a new one"}</h1>
      {sent ? (
        <p className="edu-sub" role="status">{sent}</p>
      ) : (
        <>
          <p className="edu-sub">We email a link to the address you signed up with. It works once, for an hour.</p>
          <form onSubmit={handleSubmit} noValidate>
            <div className="edu-field">
              <label htmlFor="email">Email</label>
              <input
                id="email"
                className="edu-input"
                type="email"
                autoComplete="email"
                value={email}
                aria-invalid={!!errors.email || undefined}
                aria-describedby={errors.email ? "email-error" : undefined}
                onChange={(e) => setEmail(e.target.value)}
              />
              {errors.email && <FieldError id="email-error">{errors.email}</FieldError>}
            </div>
            {errors.general && <FieldError id="general-error">{errors.general}</FieldError>}
            <button type="submit" className="edu-submit" disabled={isLoading} aria-busy={isLoading || undefined} style={{ marginTop: 8 }}>
              {isLoading && <span className="ds-spinner" aria-hidden />}
              {isLoading ? "Sending…" : "Send the link"}
            </button>
          </form>
        </>
      )}
      <p className="edu-foot">
        Remembered it?{" "}
        <Link href="/auth/login" className="ds-link" style={{ fontWeight: 600 }}>
          Log in
        </Link>
      </p>
    </EduAuthShell>
  )
}
