"use client"

import { Suspense, useCallback, useEffect, useRef, useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { useAuthStore } from "@/lib/store"
import { toast } from "sonner"
import { EduAuthShell } from "@/components/lcapix/auth/edu-auth-shell"
import { SecondStep, type SecondStepAsk } from "@/components/lcapix/auth/second-step"

/**
 * OAuth callback landing page.
 *
 * /api/auth/google finishes the code exchange, leaves the JWT in an httpOnly
 * `auth_token` cookie that lives 2 minutes, and redirects here. This page asks
 * POST /api/auth/google/session once: the response clears that cookie and sets the
 * httpOnly session cookie (R6.10), which signs every later request. The page
 * keeps no token; it records who signed in:
 *   - localStorage.user — the name shown
 *   - the Zustand auth store (lcapix-auth) — used by AuthGuard to decide if a
 *     route is accessible
 *
 * The token is never readable from document.cookie. Older builds left a
 * JS-readable 7-day `auth_token` and `user_data`; the server clears them in the
 * same response and this page expires any it can see, so revisiting
 * /auth/callback after logout cannot sign the previous user back in.
 *
 * R6.11: an account with a second factor gets no session from Google alone. The hand-off answers with a 5-minute
 * ticket instead, and this page asks for the code, passkey or recovery code (the same form as the sign-in page).
 *
 * Why the Suspense wrapper: useSearchParams forces the page off the static
 * prerender path. Wrapping the consumer in <Suspense> tells Next.js it's
 * intentional and is the documented escape hatch.
 */
export default function OAuthCallbackPage() {
  return (
    <Suspense fallback={<Spinner />}>
      <CallbackInner />
    </Suspense>
  )
}

function CallbackInner() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const login = useAuthStore((s) => s.login)
  const ran = useRef(false)
  const [ask, setAsk] = useState<SecondStepAsk | null>(null)

  // Whitelist destination paths to avoid open-redirect attacks via ?next=.
  const rawNext = searchParams.get("next") ?? "/home"
  const next =
    rawNext === "/home" || rawNext === "/auth/onboarding" ? rawNext : "/home"

  const finish = useCallback(
    (user: { id: number | string; username: string | null; email: string }) => {
      localStorage.setItem("user", JSON.stringify({ id: user.id, username: user.username, email: user.email }))
      login({ id: String(user.id), name: user.username ?? user.email, email: user.email, createdAt: new Date() })
      toast.success("Welcome!", { description: "Signed in with Google." })
      router.replace(next)
    },
    [login, next, router],
  )

  useEffect(() => {
    if (ran.current) return
    ran.current = true

    const expireLegacyCookies = () => {
      for (const name of ["auth_token", "user_data"]) {
        document.cookie = `${name}=; Max-Age=0; path=/`
      }
    }

    ;(async () => {
      try {
        const res = await fetch("/api/auth/google/session", {
          method: "POST",
          credentials: "same-origin",
          cache: "no-store",
        })
        expireLegacyCookies()
        const data = await res.json().catch(() => null)
        if (res.ok && data?.second_step) {
          setAsk(data as SecondStepAsk)
          return
        }
        if (!res.ok || !data?.user) {
          throw new Error(data?.code === "second_factor_locked" ? data.error : "Could not finish Google sign-in. Try signing in again.")
        }
        finish(data.user as { id: number | string; username: string | null; email: string })
      } catch (err) {
        expireLegacyCookies()
        const message =
          err instanceof Error ? err.message : "OAuth sign-in failed."
        toast.error("Sign-in failed", { description: message })
        router.replace("/auth/login?error=oauth_sync_failed")
      }
    })()
  }, [finish, router])

  if (ask) {
    return (
      <EduAuthShell pane="account">
        <SecondStep ask={ask} onDone={(d) => finish(d.user)} onRestart={() => router.replace("/auth/login")} />
      </EduAuthShell>
    )
  }
  return <Spinner />
}

function Spinner() {
  return (
    <div className="min-h-screen flex items-center justify-center">
      <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary" />
    </div>
  )
}
