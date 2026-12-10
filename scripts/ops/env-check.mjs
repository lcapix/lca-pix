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
  return out
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const results = checkSettings(process.env)
  for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'} ${r.what}`)
  const failed = results.filter((r) => !r.ok).length
  console.log(failed ? `\nsettings: ${failed} to fix` : '\nsettings: all pass')
  process.exit(failed ? 1 : 0)
}
