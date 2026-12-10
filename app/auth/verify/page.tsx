"use client"

// Confirm your email (doc 15 R6.5): the page the sign-up email links to. The link alone does not open the account:
// the password chosen at sign-up does too, so someone who signed up with another person's email cannot get in when
// that person clicks. Then About you, as every new account. The token is read from the address and taken out of it
// at once (it should not sit in the history).

import type React from "react"
import { useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import Link from "next/link"
import { useAuthStore } from "@/lib/store"
import { EduAuthShell, EyeIcon, FieldError } from "@/components/lcapix/auth/edu-auth-shell"
import { ErrorCard } from "@/components/lcapix/ds"

export default function VerifyEmailPage() {
  const [token, setToken] = useState<string | null>(null)
  const [read, setRead] = useState(false)
  const [password, setPassword] = useState("")
  const [showPassword, setShowPassword] = useState(false)
  const [errors, setErrors] = useState<{ password?: string; general?: string }>({})
  const [dead, setDead] = useState<string | null>(null)
  const [isLoading, setIsLoading] = useState(false)
  const router = useRouter()
  const login = useAuthStore((state) => state.login)

  useEffect(() => {
    const url = new URL(window.location.href)
    setToken(url.searchParams.get("token"))
    setRead(true)
    url.searchParams.delete("token")
    window.history.replaceState({}, "", url.toString())
  }, [])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!password) {
      setErrors({ password: "Enter the password you chose when you signed up." })
      return
    }
    setIsLoading(true)
    setErrors({})
    try {
      const response = await fetch("/api/auth/verify-email", {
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
      if (!response.ok) throw new Error(data.error || "The email was not confirmed.")
      // The session is the httpOnly cookie this answer set (R6.10): the page keeps no token of its own.
      localStorage.setItem("user", JSON.stringify(data.user))
      login({ id: data.user.id.toString(), name: data.user.username, email: data.user.email, createdAt: new Date() })
      router.push("/auth/onboarding")
    } catch (error) {
      setErrors({ general: error instanceof Error ? error.message : "The email was not confirmed. Try again." })
    } finally {
      setIsLoading(false)
    }
  }

  let body: React.ReactNode
  if (read && !token) {
    body = (
      <ErrorCard
        title="This page opens from your email"
        cause="Open the link in the email we sent when you signed up. If you cannot find it, log in and we will send a new one."
      />
    )
  } else if (dead) {
    body = <ErrorCard title="This link no longer works" cause={dead} />
  } else {
    body = (
      <form onSubmit={handleSubmit} noValidate>
        <div className="edu-field">
          <label htmlFor="password">Password</label>
          <div className="edu-pass">
            <input
              id="password"
              className="edu-input"
              type={showPassword ? "text" : "password"}
              autoComplete="current-password"
              value={password}
              aria-invalid={!!errors.password || undefined}
              aria-describedby={errors.password ? "password-error" : undefined}
              onChange={(e) => setPassword(e.target.value)}
            />
            <button type="button" onClick={() => setShowPassword((s) => !s)} aria-label={showPassword ? "Hide password" : "Show password"} aria-pressed={showPassword}>
              <EyeIcon open={!showPassword} />
            </button>
          </div>
          {errors.password && <FieldError id="password-error">{errors.password}</FieldError>}
        </div>
        {errors.general && <FieldError id="general-error">{errors.general}</FieldError>}
        <button type="submit" className="edu-submit" disabled={isLoading || !read} aria-busy={isLoading || undefined} style={{ marginTop: 8 }}>
          {isLoading && <span className="ds-spinner" aria-hidden />}
          {isLoading ? "Confirming…" : "Confirm and continue"}
        </button>
      </form>
    )
  }

  return (
    <EduAuthShell pane="account">
      <p className="edu-eyebrow">One last step</p>
      <h1 className="edu-h1">Confirm your email</h1>
      <p className="edu-sub">Type the password you chose when you signed up. That shows the account is yours.</p>
      {body}
      <p className="edu-foot">
        <Link href="/auth/login" className="ds-link" style={{ fontWeight: 600 }}>
          Log in
        </Link>{" "}
        instead
      </p>
    </EduAuthShell>
  )
}
