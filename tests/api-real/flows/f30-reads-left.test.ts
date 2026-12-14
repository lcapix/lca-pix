/**
 * F30. Reads left this hour (F2.2): the document-read allowance is readable
 * without using it. (The read that used one, POST /api/ingest/preview, left
 * with V1's study code, doc 18, 2026-12-14.)
 */
import { describe, expect, it } from 'vitest';
import { api } from '../support/api';
import { createUser } from '../support/users';

describe('F30 reads left', () => {
  it('starts at 10, looking uses none, and needs a sign-in', async () => {
    const u = await createUser('f30reads');
    const first = await api.get('/api/ingest/reads-left', { token: u.token });
    expect(first.status).toBe(200);
    expect(first.json).toEqual({ success: true, limit: 10, remaining: 10, resets_in_seconds: null });
    expect((await api.get('/api/ingest/reads-left', { token: u.token })).json.remaining).toBe(10);

    expect((await api.get('/api/ingest/reads-left')).status).toBe(401);
  });
});
