import { describe, expect, it } from 'vitest';
import { checkSettings } from '../../scripts/ops/env-check.mjs';

// scripts/ops/env-check.mjs (doc 15 R6.9): the deploy checklist's reading of the production settings.
const KEY = Buffer.alloc(32, 7).toString('base64'); // a fixed placeholder, never a real key
const GOOD = {
  JWT_SECRET: 'x'.repeat(88),
  NEXT_PUBLIC_APP_URL: 'https://app.example.test',
  RESEND_API_KEY: 're_placeholder',
  MAIL_FROM: 'LCAPIX <no-reply@example.test>',
  DATABASE_URL: 'postgresql://lcapix_app:placeholder@db.example.test/lcapix?sslmode=require',
  LCAPIX_SECRET_KEYS: `k1:${KEY}`,
  ERROR_WEBHOOK_URL: 'https://hooks.example.test/lcapix',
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

  it('R6.12: the database connects as lcapix_app, not the owner; the rate store is not memory', () => {
    expect(failing({ ...GOOD, DATABASE_URL: 'postgresql://neondb_owner:placeholder@db.example.test/lcapix' })).toEqual([expect.stringMatching(/^DATABASE_URL \(or DATABASE_USER\) connects as lcapix_app/)]);
    const { DATABASE_URL: _drop, ...noUrl } = GOOD;
    expect(failing({ ...noUrl, DATABASE_USER: 'lcapix_app' })).toEqual([]);
    expect(failing({ ...noUrl, DATABASE_USER: 'postgres' })).toHaveLength(1);
    expect(failing({ ...GOOD, RATE_LIMIT_STORE: 'memory' })).toEqual([expect.stringMatching(/^RATE_LIMIT_STORE/)]);
  });

  it('R6.12: the secret keys parse as the app reads them; the error webhook is https', () => {
    for (const bad of ['', 'k1', `k1:${Buffer.alloc(16).toString('base64')}`, `k1:${KEY},k1:${KEY}`, `bad id:${KEY}`]) {
      expect(failing({ ...GOOD, LCAPIX_SECRET_KEYS: bad }), bad).toEqual([expect.stringMatching(/^LCAPIX_SECRET_KEYS/)]);
    }
    expect(failing({ ...GOOD, LCAPIX_SECRET_KEYS: `new:${KEY},old:${KEY}` })).toEqual([]);
    expect(failing({ ...GOOD, ERROR_WEBHOOK_URL: '' })).toEqual([expect.stringMatching(/^ERROR_WEBHOOK_URL/)]);
    expect(failing({ ...GOOD, ERROR_WEBHOOK_URL: 'http://hooks.example.test/x' })).toHaveLength(1);
  });

  it('R6.12: the services off this machine need https (or a private .internal name) and the shared token', () => {
    expect(failing({ ...GOOD, LCAPIX_SERVICES_URL: 'http://127.0.0.1:8765' })).toEqual([]);
    expect(failing({ ...GOOD, LCAPIX_SERVICES_URL: 'https://models.example.test' })).toEqual([expect.stringMatching(/^LCAPIX_SERVICES_TOKEN/)]);
    expect(failing({ ...GOOD, LCAPIX_SERVICES_URL: 'http://models.example.test', LCAPIX_SERVICES_TOKEN: 't'.repeat(40) })).toEqual([expect.stringMatching(/^LCAPIX_SERVICES_URL off this machine/)]);
    expect(failing({ ...GOOD, LCAPIX_SERVICES_URL: 'http://models.railway.internal:8765', LCAPIX_SERVICES_TOKEN: 't'.repeat(40) })).toEqual([]);
    // R6.13: deploy/compose.yaml's own private name.
    expect(failing({ ...GOOD, LCAPIX_SERVICES_URL: 'http://services:8765', LCAPIX_SERVICES_TOKEN: 't'.repeat(40) })).toEqual([]);
    expect(failing({ ...GOOD, LCAPIX_SERVICES_URL: 'http://services:8765' })).toEqual([expect.stringMatching(/^LCAPIX_SERVICES_TOKEN/)]);
    expect(failing({ ...GOOD, LCAPIX_COMPANY_FILES_MAX_MB: '0' })).toHaveLength(1);
  });
});
