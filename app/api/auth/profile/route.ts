import { NextRequest, NextResponse } from "next/server"
import { readJson } from "@/lib/http"
import { COLUMN_LIMITS, firstLengthError } from "@/lib/field-limits"
import { requireAuth, isPasswordLogin } from "@/lib/auth"
import { isAuthError } from "@/lib/route-guard"
import { query, execute } from "@/lib/db-helpers"
import { isAcceptedUseCase, needsOnboarding } from "@/lib/onboarding"

/**
 * GET  /api/auth/profile  → return the current user's profile fields.
 * PUT  /api/auth/profile  → update full_name / company (institution) / role /
 *                           use_case / country. On the first save we also
 *                           stamp onboarded_at so the onboarding gate stops
 *                           firing. { skip: true } stamps it and saves nothing
 *                           ("Skip for now", F1.3).
 *
 * Required on a save: full_name. Institution and the rest are optional
 * (lib/onboarding.ts).
 */

interface AccountRow {
  id: number
  username: string
  email: string
  full_name: string | null
  company: string | null
  role: string | null
  use_case: string | null
  country: string | null
  onboarded_at: string | null
  account_type: string
}

export async function GET(request: NextRequest) {
  try {
    const userId = await requireAuth(request)
    const rows = await query<any>(
      `SELECT id, username, email, full_name, company, role, use_case,
              country, onboarded_at, account_type, created_at, password_hash
         FROM account WHERE id = ? LIMIT 1`,
      [userId],
    )
    if (rows.length === 0) {
      return NextResponse.json({ error: "User not found" }, { status: 404 })
    }
    const u: AccountRow = rows[0]
    return NextResponse.json({
      success: true,
      profile: {
        id: u.id,
        username: u.username,
        email: u.email,
        fullName: u.full_name,
        company: u.company,
        role: u.role,
        useCase: u.use_case,
        country: u.country,
        onboardedAt: u.onboarded_at,
        createdAt: (u as any).created_at ?? null,
        // How this account signs in (Your account shows the password form only for a password).
        signsInWith: isPasswordLogin((u as any).password_hash) ? "password" : "google",
        needsOnboarding: needsOnboarding(u),
      },
    })
  } catch (e: any) {
    if (isAuthError(e)) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }
    console.error("GET /api/auth/profile failed:", e)
    return NextResponse.json({ error: "Internal error" }, { status: 500 })
  }
}

export async function PUT(request: NextRequest) {
  try {
    const userId = await requireAuth(request)
    const json = await readJson(request)
    if (!json.ok) return json.response
    const body = json.body

    // "Skip for now": finish onboarding, change nothing else.
    if (body.skip === true) {
      const keys = Object.keys(body).filter((k) => k !== "skip")
      if (keys.length) {
        return NextResponse.json({ error: "Skip takes no other fields." }, { status: 400 })
      }
      await execute(`UPDATE account SET onboarded_at = COALESCE(onboarded_at, NOW()) WHERE id = ?`, [userId])
      return NextResponse.json({ success: true, skipped: true })
    }

    const fullName = trimOrNull(body.fullName)
    const company = trimOrNull(body.company)
    const role = trimOrNull(body.role)
    const useCase = trimOrNull(body.useCase)
    const country = trimOrNull(body.country)

    if (!fullName) {
      return NextResponse.json(
        { error: "Full name is required." },
        { status: 400 },
      )
    }
    // PROF-1: each value must fit its column (strict mode refuses a longer one).
    const A = COLUMN_LIMITS.account
    const tooLong = firstLengthError([
      ["Full name", fullName, A.full_name],
      ["Company", company, A.company],
      ["Role", role, A.role],
      ["Use case", useCase, A.use_case],
      ["Country", country, A.country],
    ])
    if (tooLong) {
      return NextResponse.json({ error: tooLong }, { status: 400 })
    }
    if (useCase && !isAcceptedUseCase(useCase)) {
      return NextResponse.json(
        { error: "Invalid use case." },
        { status: 400 },
      )
    }

    await execute(
      `UPDATE account
          SET full_name = ?, company = ?, role = ?, use_case = ?, country = ?,
              onboarded_at = COALESCE(onboarded_at, NOW())
        WHERE id = ?`,
      [fullName, company, role, useCase, country, userId],
    )
    // The organisation made at sign-up (migrate-200) took a placeholder name
    // before the company was known: it takes the company's now. One the person
    // has named themselves keeps its name.
    if (company) {
      await execute(
        `UPDATE organizations SET org_name = LEFT(?, 160)
          WHERE created_by = ? AND (org_name COLLATE "C") LIKE '%''s organisation'`,
        [company, userId],
      )
    }

    return NextResponse.json({ success: true })
  } catch (e: any) {
    if (isAuthError(e)) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }
    console.error("PUT /api/auth/profile failed:", e)
    return NextResponse.json({ error: "Internal error" }, { status: 500 })
  }
}

function trimOrNull(v: unknown): string | null {
  if (typeof v !== "string") return null
  const t = v.trim()
  return t.length === 0 ? null : t
}
