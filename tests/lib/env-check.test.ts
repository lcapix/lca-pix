import { describe, expect, it } from 'vitest';
import { checkSettings } from '../../scripts/ops/env-check.mjs';

// scripts/ops/env-check.mjs (doc 15 R6.9): the deploy checklist's reading of the production settings.
const GOOD = {
  JWT_SECRET: 'x'.repeat(88),
  NEXT_PUBLIC_APP_URL: 'https://app.example.test',
  RESEND_API_KEY: 're_placeholder',
  MAIL_FROM: 'LCAPIX <no-reply@example.test>',
};
const failing = (env: Record<string, string>) => checkSettings(env).filter((r: any) => !r.ok).map((r: any) => r.what);

describe('env-check', () => {
  it('passes a complete production setting with no SAP', () => {
    expect(failing(GOOD)).toEqual([]);
  });

  it('SAP set without SAP_ORG_ID, or with a malformed one, fails; named, it passes', () => {
    const sap = { ...GOOD, SAP_BASE_URL: 'https://sap.example.test', SAP_API_KEY: 'k' };
    expect(failing(sap)).toEqual([expect.stringMatching(/^SAP: SAP_ORG_ID names the one company/)]);
    expect(failing({ ...sap, SAP_ORG_ID: 'acme' })).toHaveLength(1);
    expect(failing({ ...sap, SAP_ORG_ID: '12' })).toEqual([]);
    expect(failing({ ...GOOD, SAP_BASE_URL: 'https://sap.example.test', SAP_ORG_ID: '12' })).toEqual([expect.stringMatching(/^SAP: SAP_BASE_URL comes with/)]);
    expect(failing({ ...GOOD, SAP_PASSWORD: 'p' })).toEqual([expect.stringMatching(/^SAP: no stray/)]);
  });

  it('email: both Resend settings, and no outbox folder', () => {
    expect(failing({ ...GOOD, MAIL_FROM: '' })).toEqual([expect.stringMatching(/^RESEND_API_KEY and MAIL_FROM/)]);
    expect(failing({ ...GOOD, MAIL_OUTBOX_DIR: '/tmp/x' })).toEqual([expect.stringMatching(/^MAIL_OUTBOX_DIR is not set/)]);
  });

  it('the address is https with no path or trailing slash; the JWT secret is long enough', () => {
    for (const bad of ['http://app.example.test', 'https://app.example.test/', 'https://app.example.test/x', 'app.example.test', '']) {
      expect(failing({ ...GOOD, NEXT_PUBLIC_APP_URL: bad }), bad).toEqual([expect.stringMatching(/^NEXT_PUBLIC_APP_URL/)]);
    }
    expect(failing({ ...GOOD, JWT_SECRET: 'short' })).toEqual([expect.stringMatching(/^JWT_SECRET/)]);
  });
});
