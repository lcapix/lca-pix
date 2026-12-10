#!/usr/bin/env node
/**
 * The deploy checklist's settings check (doc 15 R6.9; extended at R6.12): reads the production settings from the
 * environment it runs in and fails on any that would let the deployed app misbehave quietly. Run it with the host's
 * production settings loaded (for example through the host's own "run with the project's variables" command):
 *
 *   node scripts/ops/env-check.mjs
 *
 * It prints which setting is wrong and why, never a value.
 */
import { pathToFileURL } from 'node:url'

const set = (env, k) => typeof env[k] === 'string' && env[k].trim() !== ''

/** Each check: { ok, what }. `env` is the production environment. */
export function checkSettings(env) {
  const out = []
  const check = (ok, what) => out.push({ ok: Boolean(ok), what })

  // Sign-in.
  check(set(env, 'JWT_SECRET') && env.JWT_SECRET.length >= 32, 'JWT_SECRET is set and at least 32 characters (64 random bytes recommended)')
  const app = (env.NEXT_PUBLIC_APP_URL ?? '').trim()
  let appOk = false
  try {
    const u = new URL(app)
    appOk = u.protocol === 'https:' && !app.endsWith('/') && u.pathname === '/' && !u.search && !u.hash
  } catch {}
  check(appOk, 'NEXT_PUBLIC_APP_URL is the https address, no path and no trailing slash (emailed links and Google sign-in use it)')

  // Email (R6.5): sign-up and password reset send links; without a service they answer 503.
  const resend = set(env, 'RESEND_API_KEY')
  const from = set(env, 'MAIL_FROM')
  check(resend && from, 'RESEND_API_KEY and MAIL_FROM are both set (without them sign-up and password reset answer 503)')
  check(!set(env, 'MAIL_OUTBOX_DIR'), 'MAIL_OUTBOX_DIR is not set (in production it would write emails, with their links, to the server\'s disk)')

  // SAP (R6.9, gap 1): one connection for the deployment, so it must name the one company it belongs to.
  if (set(env, 'SAP_BASE_URL')) {
    check(set(env, 'SAP_API_KEY') || (set(env, 'SAP_USER') && set(env, 'SAP_PASSWORD')), 'SAP: SAP_BASE_URL comes with SAP_API_KEY, or SAP_USER and SAP_PASSWORD')
    check(/^[1-9][0-9]*$/.test((env.SAP_ORG_ID ?? '').trim()), 'SAP: SAP_ORG_ID names the one company (its organisation id) the SAP connection belongs to')
  } else {
    check(!set(env, 'SAP_ORG_ID') && !set(env, 'SAP_API_KEY') && !set(env, 'SAP_USER') && !set(env, 'SAP_PASSWORD'), 'SAP: no stray SAP_* settings without SAP_BASE_URL')
  }
  // Database (R6.12, gap 2): the app connects as lcapix_app, so row-level security binds every company's rows.
  let dbUser = ''
  if (set(env, 'DATABASE_URL')) {
    try {
      dbUser = decodeURIComponent(new URL(env.DATABASE_URL).username)
    } catch {}
  } else {
    dbUser = (env.DATABASE_USER ?? '').trim()
  }
  check(dbUser === 'lcapix_app', 'DATABASE_URL (or DATABASE_USER) connects as lcapix_app, not the owner (as the owner, row-level security is skipped: db/pg/roles/app-role.sql)')
  check(!set(env, 'RATE_LIMIT_STORE') || env.RATE_LIMIT_STORE.trim() === 'postgres', 'RATE_LIMIT_STORE is unset or postgres (memory counts per server process, so limits multiply with servers)')

  // Sealed secrets (R6.9, R6.11): authenticator-app secrets and connector secrets are sealed with these keys.
  let keysOk = false
  if (set(env, 'LCAPIX_SECRET_KEYS')) {
    const ids = new Set()
    keysOk = env.LCAPIX_SECRET_KEYS.split(',').map((p) => p.trim()).filter(Boolean).every((part) => {
      const i = part.indexOf(':')
      const id = i < 0 ? '' : part.slice(0, i)
      if (!/^[A-Za-z0-9_-]{1,32}$/.test(id) || ids.has(id)) return false
      ids.add(id)
      return Buffer.from(part.slice(i + 1), 'base64').length === 32
    }) && ids.size > 0
  }
  check(keysOk, 'LCAPIX_SECRET_KEYS is "id:key" pairs, each key 32 random bytes in base64, ids unique (without it no one can add an authenticator app)')

  // Error monitoring (R6.12): unset, errors stay only in the host's logs.
  let hookOk = false
  try {
    hookOk = new URL((env.ERROR_WEBHOOK_URL ?? '').trim()).protocol === 'https:'
  } catch {}
  check(hookOk, 'ERROR_WEBHOOK_URL is an https address that takes a JSON POST (a team chat\'s incoming webhook works), so errors reach a person')

  // The local services (OCR, the local model, embeddings): on another machine they need the shared token.
  if (set(env, 'LCAPIX_SERVICES_URL')) {
    let local = false
    let proto = ''
    let host = ''
    try {
      const u = new URL(env.LCAPIX_SERVICES_URL.trim())
      host = u.hostname
      proto = u.protocol
      local = ['127.0.0.1', 'localhost', '[::1]'].includes(host)
    } catch {}
    check(proto === 'http:' || proto === 'https:', 'LCAPIX_SERVICES_URL is an http(s) address')
    if (!local) {
      // A private network's name has no dot (Docker compose's "services", deploy/compose.yaml) or ends .internal.
      const privateName = host !== '' && (!host.includes('.') || host.endsWith('.internal'))
      check(proto === 'https:' || privateName, 'LCAPIX_SERVICES_URL off this machine is https, or http on a private network (a name with no dot, as in deploy/compose.yaml, or ending .internal)')
      check(set(env, 'LCAPIX_SERVICES_TOKEN') && env.LCAPIX_SERVICES_TOKEN.trim().length >= 32, 'LCAPIX_SERVICES_TOKEN is set, at least 32 characters, the same value as on the services (serve.py answers nothing else off this machine)')
    }
  }
  if (set(env, 'LCAPIX_COMPANY_FILES_MAX_MB')) {
    const mb = Number(env.LCAPIX_COMPANY_FILES_MAX_MB)
    check(Number.isFinite(mb) && mb > 0, 'LCAPIX_COMPANY_FILES_MAX_MB, when set, is a number of megabytes above 0')
  }
  return out
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const results = checkSettings(process.env)
  for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'} ${r.what}`)
  const failed = results.filter((r) => !r.ok).length
  console.log(failed ? `\nsettings: ${failed} to fix` : '\nsettings: all pass')
  process.exit(failed ? 1 : 0)
}
