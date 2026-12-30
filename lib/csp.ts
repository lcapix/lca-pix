/**
 * The Content Security Policy, enforced, with a fresh nonce for every page (doc 15 R6.10, SECURITY_PLAN S9). Scripts run
 * only when they carry this request's nonce, or were loaded by one that does ('strict-dynamic'), so an injected inline
 * script no longer runs: 'unsafe-inline' is gone from script-src. Next.js reads the nonce from the request's own CSP
 * header (set by the middleware) and puts it on its bootstrap scripts; pages render per request so each gets its own.
 *
 * The rest is as it was (next.config.mjs before R6.10): the browser talks only to this origin and Google Fonts (every
 * third-party API is called from the server); inline styles stay allowed (style attributes throughout the screens).
 * 'unsafe-eval' only for the development server (React Refresh).
 */
import { randomBytes } from 'node:crypto'

export function newNonce(): string {
  return randomBytes(16).toString('base64')
}

export function contentSecurityPolicy(nonce: string, dev: boolean = process.env.NODE_ENV === 'development'): string {
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ''}`,
    "style-src 'self' 'unsafe-inline' fonts.googleapis.com",
    "font-src 'self' fonts.gstatic.com data:",
    "img-src 'self' data: blob: https:",
    "connect-src 'self'",
    "frame-ancestors 'none'",
    // A 3D file is read in a worker of our own (lib/shapes/read-worker.ts), so it never leaves the browser.
    "worker-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self' accounts.google.com",
  ].join('; ')
}
