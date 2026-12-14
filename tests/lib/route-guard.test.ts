/**
 * lib/route-guard: the 401 mapping for requireAuth failures. (The project and
 * case access-denied mapping left with V1's study code, doc 18, 2026-12-14.)
 */
import { describe, it, expect } from 'vitest';
import { AuthError } from '@/lib/auth';
import { isAuthError } from '@/lib/route-guard';

describe('isAuthError', () => {
  it('is true for an AuthError', () => {
    expect(isAuthError(new AuthError('User account not found or inactive'))).toBe(true);
    expect(isAuthError(new AuthError('Invalid or expired token'))).toBe(true);
  });

  it('is true for the messages requireAuth has always used (mocks, older throws)', () => {
    for (const m of [
      'Unauthorized',
      'No authentication token provided',
      'Invalid or expired token',
      'User account not found or inactive',
    ]) {
      expect(isAuthError(new Error(m))).toBe(true);
    }
  });

  it('is false for anything else', () => {
    expect(isAuthError(new Error('connect ETIMEDOUT db:3306'))).toBe(false);
    expect(isAuthError(new Error('Admin privileges required'))).toBe(false);
    expect(isAuthError(new Error('Invalid or expired token, and more'))).toBe(false);
    expect(isAuthError(null)).toBe(false);
    expect(isAuthError(undefined)).toBe(false);
    expect(isAuthError('Unauthorized')).toBe(false);
  });
});
