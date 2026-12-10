"use client"

// An invitation to join an organisation (doc 15 R6.6, gap 8): the page the invitation email links to. It says who
// invited you, to which company and as what. Accepting needs a sign-in with the invited email as well as this link
// (the link proves the inbox, the sign-in the account). Not signed in: log in (this page comes back after) or create
// an account with that email, then open the link again. Signed in as someone else: log out and use that email.
// Declining needs only the link.
//
// The token is read from the address and taken out of it at once (it should not sit in the history); this tab keeps
// it while the person logs in, and drops it once the invitation is answered.

import type React from "react"
import { useCallback, useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import Link from "next/link"
import { EduAuthShell } from "@/components/lcapix/auth/edu-auth-shell"
import { Button, Callout, ErrorCard } from "@/components/lcapix/ds"
import { RETURN_KEY } from "@/lib/api-client"
import { signOut } from "@/lib/auth/sign-out"

const KEPT = "lcapix-invite"

type Invitation = { org_name: string; org_role: "admin" | "accountant" | "member"; email: string; invited_by: string | null; expires_at: string }
type Me = { email: string } | null

const ROLE: Record<Invitation["org_role"], string> = {
  admin: "an admin, who runs the books and manages people",
  accountant: "the accountant, who works in the books and takes the year-end set",
  member: "a member, who works on products and studies",
}

function keep(token: string | null) {
  try {
    if (token) sessionStorage.setItem(KEPT, token)
    else sessionStorage.removeItem(KEPT)
  } catch {
    /* no storage: the person opens the link again after logging in */
  }
}

export default function InvitePage() {
  const router = useRouter()
  const [token, setToken] = useState<string | null>(null)
  const [read, setRead] = useState(false)
  const [invitation, setInvitation] = useState<Invitation | null>(null)
  const [dead, setDead] = useState<string | null>(null)
  const [me, setMe] = useState<Me>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<"accept" | "decline" | null>(null)
  const [declined, setDeclined] = useState(false)

  useEffect(() => {
    const url = new URL(window.location.href)
    let t = url.searchParams.get("token")
    if (t) {
      url.searchParams.delete("token")
      window.history.replaceState({}, "", url.toString())
    } else {
      try {
        t = sessionStorage.getItem(KEPT)
      } catch {
        t = null
      }
    }
    keep(t)
    setToken(t)
    setRead(true)
  }, [])

  const load = useCallback(async (t: string) => {
    setError(null)
    try {
      const r = await fetch("/api/invitations/peek", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token: t }) })
      const data = await r.json().catch(() => ({}))
      if (r.status === 400 && data.code === "link_dead") {
        keep(null)
        setDead(data.error)
        return
      }
      if (!r.ok) throw new Error(data.error || "We could not read the invitation.")
      setInvitation(data.invitation)
      // Who is signed in here, if anyone (a stale token counts as nobody).
      let bearer: string | null = null
      try {
        bearer = localStorage.getItem("auth_token")
      } catch {}
      if (bearer) {
        const p = await fetch("/api/auth/profile", { headers: { Authorization: `Bearer ${bearer}` }, cache: "no-store" }).catch(() => null)
        const pd = p && p.ok ? await p.json().catch(() => null) : null
        setMe(pd?.profile?.email ? { email: String(pd.profile.email) } : null)
      } else setMe(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : "We could not reach LCAPIX. Check your connection and try again.")
    }
  }, [])

  useEffect(() => {
    if (read && token) void load(token)
  }, [read, token, load])

  const sameEmail = !!(me && invitation && me.email.toLowerCase() === invitation.email.toLowerCase())

  const accept = async () => {
    if (!token) return
    setBusy("accept")
    setError(null)
    try {
      const bearer = localStorage.getItem("auth_token")
      const r = await fetch("/api/invitations/accept", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}) },
        body: JSON.stringify({ token }),
      })
      const data = await r.json().catch(() => ({}))
      if (r.status === 400 && data.code === "link_dead") {
        keep(null)
        setDead(data.error)
        return
      }
      if (r.status === 401) {
        setMe(null)
        throw new Error("Your session ended. Log in again to accept.")
      }
      if (!r.ok) throw new Error(data.error || "The invitation was not accepted.")
      keep(null)
      // A full load, so the workspace reads which company you act for afresh.
      window.location.assign("/w")
    } catch (e) {
      setError(e instanceof Error ? e.message : "The invitation was not accepted. Try again.")
    } finally {
      setBusy(null)
    }
  }

  const decline = async () => {
    if (!token) return
    setBusy("decline")
    setError(null)
    try {
      const r = await fetch("/api/invitations/decline", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token }) })
      const data = await r.json().catch(() => ({}))
      if (r.status === 400 && data.code === "link_dead") {
        keep(null)
        setDead(data.error)
        return
      }
      if (!r.ok) throw new Error(data.error || "The invitation was not declined.")
      keep(null)
      setDeclined(true)
    } catch (e) {
      setError(e instanceof Error ? e.message : "The invitation was not declined. Try again.")
    } finally {
      setBusy(null)
    }
  }

  // Back here after logging in (this tab keeps the token meanwhile).
  const toLogin = () => {
    try {
      sessionStorage.setItem(RETURN_KEY, "/invite")
    } catch {}
    router.push("/auth/login")
  }
  const switchAccount = () => {
    try {
      sessionStorage.setItem(RETURN_KEY, "/invite")
    } catch {}
    signOut((path) => router.push(path))
  }

  let body: React.ReactNode
  if (read && !token) {
    body = <ErrorCard title="This page opens from your email" cause="Open the link in the invitation email. If you cannot find it, ask whoever invited you to send a new one." />
  } else if (dead) {
    body = <ErrorCard title="This invitation no longer works" cause={dead} />
  } else if (declined) {
    body = <Callout tone="info">You declined the invitation. Nobody was added, and the link no longer works.</Callout>
  } else if (!invitation) {
    body = error ? <ErrorCard title="We could not read the invitation" cause={error} /> : <p className="edu-sub">Reading the invitation…</p>
  } else {
    const who = invitation.invited_by ?? "Someone"
    body = (
      <div>
        <p className="edu-sub" style={{ marginTop: 0 }}>
          {who} invited <strong>{invitation.email}</strong> to join <strong>{invitation.org_name}</strong> as {ROLE[invitation.org_role]}. The link works until{" "}
          {new Date(invitation.expires_at).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" })}.
        </p>
        {error && <ErrorCard title="That did not go through" cause={error} />}
        {sameEmail ? (
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 12 }}>
            <Button variant="primary" onClick={accept} busy={busy === "accept"} disabled={!!busy}>
              Accept and join
            </Button>
            <Button variant="secondary" onClick={decline} busy={busy === "decline"} disabled={!!busy}>
              Decline
            </Button>
          </div>
        ) : me ? (
          <>
            <Callout tone="warn">
              You are signed in as {me.email}. This invitation is for {invitation.email}: log out, then log in with that email (or create an account with it) to accept.
            </Callout>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 12 }}>
              <Button variant="primary" onClick={switchAccount} disabled={!!busy}>
                Log out and use {invitation.email}
              </Button>
              <Button variant="secondary" onClick={decline} busy={busy === "decline"} disabled={!!busy}>
                Decline
              </Button>
            </div>
          </>
        ) : (
          <>
            <p className="edu-sub">
              To accept, log in with {invitation.email}. No account yet? Create one with that email, confirm it from the email we send, then open this invitation&apos;s link again.
            </p>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 12 }}>
              <Button variant="primary" onClick={toLogin} disabled={!!busy}>
                Log in to accept
              </Button>
              <Link href="/auth/signup" className="ds-btn" style={{ textDecoration: "none" }}>
                Create an account
              </Link>
              <Button variant="secondary" onClick={decline} busy={busy === "decline"} disabled={!!busy}>
                Decline
              </Button>
            </div>
          </>
        )}
      </div>
    )
  }

  return (
    <EduAuthShell pane="account">
      <p className="edu-eyebrow">An invitation</p>
      <h1 className="edu-h1">{invitation && !dead && !declined ? `Join ${invitation.org_name}` : "Join a company on LCAPIX"}</h1>
      {body}
    </EduAuthShell>
  )
}
