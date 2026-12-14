/**
 * Route-side helpers for the auth decisions in lib/auth.ts.
 *
 * Kept out of lib/auth.ts on purpose: route tests replace '@/lib/auth' with
 * mocks, and `isAuthError` stays real.
 *
 * Any requireAuth failure (no/bad/revoked token, unknown or deactivated
 * account) is 401, never 500. (V1's project and case checks left with V1's
 * study tables, doc 18, 2026-12-14.)
 */

// The messages requireAuth has always thrown. Matched as well as the AuthError
// type so a plain Error with one of them (older code, test mocks) is still 401.
const AUTH_ERROR_MESSAGES = new Set([
  'Unauthorized',
  'No authentication token provided',
  'Invalid or expired token',
  'User account not found or inactive',
]);

/** True when `error` means "not authenticated" (map it to 401). */
export function isAuthError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const e = error as { name?: unknown; message?: unknown };
  return e.name === 'AuthError' || (typeof e.message === 'string' && AUTH_ERROR_MESSAGES.has(e.message));
}
