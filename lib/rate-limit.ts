/**
 * Rate limiting and request-size guards for the API routes.
 *
 * A limit is a policy (N requests per window) applied to a key built from the
 * caller (IP, user id, email). `enforceRateLimit` returns null when the request
 * may go ahead, or a ready 429 response with `Retry-After` when it may not.
 *
 *   const limited = await enforceRateLimit(RATE_LIMITS.uploads, [userId]);
 *   if (limited) return limited;
 *
 * Two layers (doc 15 R6.3, SECURITY_PLAN S7). middleware.ts counts every
 * /api request against a default per person (reads, writes) or, signed out,
 * per address (anonymous). The routes add their own class on top: sign-in,
 * sign-up, Google, uploads, exports, AI runs, adding people.
 *
 * Where the counts live (S-D4): in production (NODE_ENV=production) the
 * Postgres table rate_counters (migrate-288), shared by every server
 * process; one atomic upsert per check. Elsewhere (dev, tests) an in-memory
 * sliding-window log, per process. RATE_LIMIT_STORE=postgres or =memory
 * chooses either; UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN (or
 * KV_REST_API_URL + KV_REST_API_TOKEN) choose the Upstash REST store. Anything
 * else can be plugged in at startup with `setRateLimitStore()`.
 *
 * If the store fails, a policy marked failClosed (sign-in, sign-up, Google)
 * refuses with 503 and Retry-After: an attacker must not get unlimited tries
 * while the counter is down. Every other policy allows the request and logs a
 * warning: a broken counter must not stop people working.
 *
 * Client IP: the first `x-forwarded-for` hop, then `x-real-ip`. Behind no
 * proxy the header is client controlled, so the host's proxy must overwrite
 * it for per-address limits to hold (R6.12 picks the host).
 */
import { createHash } from 'node:crypto';
import { NextResponse } from 'next/server';

export interface RateLimitPolicy {
  /** Short id, used as the key prefix (e.g. 'login'). */
  id: string;
  /** Requests allowed per window. */
  limit: number;
  /** Window length in milliseconds. */
  windowMs: number;
  /** Refuse (503) when the store cannot count, instead of allowing: sign-in, sign-up, Google. */
  failClosed?: boolean;
}

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  /** Milliseconds until another request would be allowed (0 when allowed). */
  retryAfterMs: number;
  /** The store could not count and the policy fails closed: refused with 503, not 429. */
  unavailable?: boolean;
  /** The first refusal in this window for this caller: the one the security log records (lib/security-events.ts). */
  firstRefusal?: boolean;
}

/** A backing store: record one hit for `key` under `policy` at time `now`. */
export interface RateLimitStore {
  hit(key: string, policy: RateLimitPolicy, now: number): Promise<RateLimitResult>;
  /** What is left for `key`, without recording a hit ("Reads left this hour"). */
  peek?(key: string, policy: RateLimitPolicy, now: number): Promise<RateLimitResult>;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/**
 * The limits the app applies, each enforced by one route (or the helper it
 * calls), or by middleware.ts for the defaults: sign-in, sign-up and Google
 * (app/api/auth), the study import's allowance (read by /api/ingest/reads-left), PubChem
 * enrichment, the BLS / EIA / Metals cost lookups
 * (lib/integrations/rate-lookup.ts), the emails looked up when adding people,
 * uploads, exports, and the per-person defaults for reads and writes.
 * tests/lib/rate-limit-wiring.test.ts fails if a policy here is not enforced.
 */
export const RATE_LIMITS = {
  /** Per IP + email, every attempt. */
  login: { id: 'login', limit: 5, windowMs: MINUTE, failClosed: true },
  /**
   * Per account (the email typed), failed sign-ins only, from any address: past
   * 20 in an hour the account's sign-in waits, even with the right password.
   * An email with no account counts the same, so the wait says nothing about
   * whether one exists.
   */
  loginAccount: { id: 'login-account', limit: 20, windowMs: HOUR, failClosed: true },
  /** Per address, every sign-in attempt across emails (an office signs in from one address). */
  loginAddress: { id: 'login-address', limit: 60, windowMs: HOUR, failClosed: true },
  /** Per IP. */
  signup: { id: 'signup', limit: 3, windowMs: HOUR, failClosed: true },
  /**
   * Per recipient, every email a sign-up or "forgot password" would send (R6.5): 5 an hour, counted for any
   * well-formed email whether or not it has an account, so a wait tells nothing and an inbox cannot be flooded.
   */
  emailTo: { id: 'email-to', limit: 5, windowMs: HOUR, failClosed: true },
  /** Per address, asking for a reset link and using one (R6.5). */
  passwordLinks: { id: 'password-links', limit: 10, windowMs: HOUR, failClosed: true },
  /**
   * Per account, wrong answers at a sign-in's second step (R6.11): 10 in 15 minutes, then it waits. Well before the
   * 100 wrong codes in a row that turn an authenticator app off (NIST SP 800-63B §5.2.2).
   */
  secondStep: { id: 'second-step', limit: 10, windowMs: 15 * MINUTE, failClosed: true },
  /** Per address, Google sign-in: its start and its return from Google each count. */
  google: { id: 'google', limit: 20, windowMs: 10 * MINUTE, failClosed: true },
  /** Per user: each upload can fan out to several LLM calls. */
  ingestPreview: { id: 'ingest-preview', limit: 10, windowMs: HOUR },
  // insights, assessments and changes guarded V1's Magic Insights, runs and what-if routes; they left with them
  // (doc 18, 2026-12-14). Their ids stay readable in the security log (components/lcapix/workspace/security-log.tsx).
  /** Per user: one call can make hundreds of PubChem requests. */
  pubchemEnrich: { id: 'pubchem-enrich', limit: 5, windowMs: HOUR },
  /** Per user, shared by the BLS / EIA / Metals rate lookups (upstream quotas). */
  costRates: { id: 'cost-rates', limit: 60, windowMs: HOUR },
  /** Per user, per email looked up when adding people (a list of emails is one request). */
  memberLookups: { id: 'member-lookups', limit: 200, windowMs: HOUR },
  /**
   * Per user, every file upload but the study import (ingestPreview): kept
   * originals, bank statements, payroll journals, Green Button bills, a case's
   * documents. 300 an hour is above a person's own pace through a month of
   * paper, one file a request (SECURITY_PLAN.md S7).
   */
  uploads: { id: 'uploads', limit: 300, windowMs: HOUR },
  /** Per address, opening or answering a supplier's link (R10): no sign-in, so guessing links is slow whatever they hold. */
  supplierLink: { id: 'supplier-link', limit: 60, windowMs: 10 * MINUTE },
  /** Per supplier link, answers sent: each file is read, which is work. */
  supplierAnswer: { id: 'supplier-answer', limit: 10, windowMs: HOUR },
  /** Per address, a partner system asking for a PACT access token (R10). */
  pactToken: { id: 'pact-token', limit: 60, windowMs: 10 * MINUTE },
  /** Per partner system, its calls to the footprints this company shares. */
  pactCalls: { id: 'pact-calls', limit: 600, windowMs: 10 * MINUTE },
  /** Per user, every file built for download: reports, the year-end set, the inventory and footprint exports, the organisation's export. */
  exports: { id: 'exports', limit: 60, windowMs: HOUR },
  /**
   * The defaults, in middleware.ts, on every /api request. Per person: reads
   * (GET, HEAD) 600 a minute, above a person clicking through every screen,
   * each of which asks a few times (doc 15 gap 13: each /api/w read loads the
   * whole company); writes 120 a minute. Signed out (or a token that does not
   * verify), per address.
   */
  reads: { id: 'reads', limit: 600, windowMs: MINUTE },
  writes: { id: 'writes', limit: 120, windowMs: MINUTE },
  anonymous: { id: 'anonymous', limit: 120, windowMs: MINUTE },
} satisfies Record<string, RateLimitPolicy>;

// ── In-memory store ──────────────────────────────────────────────────────────

interface Entry {
  hits: number[]; // ascending timestamps inside the window
  windowMs: number;
  refused?: boolean; // refused since the last request it allowed
}

export class MemoryRateLimitStore implements RateLimitStore {
  private entries = new Map<string, Entry>();
  private readonly maxKeys: number;
  private readonly sweepEveryMs: number;
  private lastSweep = 0;

  constructor(opts: { maxKeys?: number; sweepEveryMs?: number } = {}) {
    this.maxKeys = opts.maxKeys ?? 50_000;
    this.sweepEveryMs = opts.sweepEveryMs ?? MINUTE;
  }

  async hit(key: string, policy: RateLimitPolicy, now: number): Promise<RateLimitResult> {
    if (now - this.lastSweep >= this.sweepEveryMs) this.sweep(now);

    const cutoff = now - policy.windowMs;
    const entry = this.entries.get(key) ?? { hits: [], windowMs: policy.windowMs };
    entry.windowMs = policy.windowMs;
    while (entry.hits.length && entry.hits[0] <= cutoff) entry.hits.shift();

    if (entry.hits.length >= policy.limit) {
      const firstRefusal = !entry.refused;
      entry.refused = true;
      this.entries.set(key, entry);
      return {
        allowed: false,
        limit: policy.limit,
        remaining: 0,
        retryAfterMs: Math.max(1, entry.hits[0] + policy.windowMs - now),
        firstRefusal,
      };
    }

    entry.refused = false;
    entry.hits.push(now);
    // Re-insert so Map order tracks recency (oldest first for eviction).
    this.entries.delete(key);
    this.entries.set(key, entry);
    if (this.entries.size > this.maxKeys) this.evict(now);

    return {
      allowed: true,
      limit: policy.limit,
      remaining: policy.limit - entry.hits.length,
      retryAfterMs: 0,
    };
  }

  async peek(key: string, policy: RateLimitPolicy, now: number): Promise<RateLimitResult> {
    const cutoff = now - policy.windowMs;
    const hits = (this.entries.get(key)?.hits ?? []).filter((t) => t > cutoff);
    const remaining = Math.max(0, policy.limit - hits.length);
    return {
      allowed: remaining > 0,
      limit: policy.limit,
      remaining,
      retryAfterMs: remaining > 0 ? 0 : Math.max(1, hits[0] + policy.windowMs - now),
    };
  }

  /** Drop keys whose every hit has left its window. */
  sweep(now: number): void {
    this.lastSweep = now;
    for (const [key, entry] of this.entries) {
      const last = entry.hits[entry.hits.length - 1];
      if (last === undefined || last <= now - entry.windowMs) this.entries.delete(key);
    }
  }

  size(): number {
    return this.entries.size;
  }

  private evict(now: number): void {
    this.sweep(now);
    for (const key of this.entries.keys()) {
      if (this.entries.size <= this.maxKeys) break;
      this.entries.delete(key);
    }
  }
}

// ── Upstash / Vercel KV REST store ───────────────────────────────────────────

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/**
 * Fixed-window counter over the Upstash Redis REST API: one pipeline call,
 * INCR on a key per window, PEXPIRE so it cleans itself up.
 */
export class UpstashRestRateLimitStore implements RateLimitStore {
  private readonly baseUrl: string;

  constructor(
    url: string,
    private readonly token: string,
    private readonly fetchImpl: FetchLike = (i, init) => fetch(i, init),
  ) {
    this.baseUrl = url.replace(/\/+$/, '');
  }

  async hit(key: string, policy: RateLimitPolicy, now: number): Promise<RateLimitResult> {
    const window = Math.floor(now / policy.windowMs);
    const redisKey = `rl:${key}:${window}`;
    const res = await this.fetchImpl(`${this.baseUrl}/pipeline`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify([
        ['INCR', redisKey],
        ['PEXPIRE', redisKey, String(policy.windowMs)],
      ]),
      signal: AbortSignal.timeout(2000),
    });
    if (!res.ok) throw new Error(`rate-limit store HTTP ${res.status}`);
    const out = (await res.json()) as Array<{ result?: unknown; error?: string }>;
    const count = Number(out?.[0]?.result);
    if (!Number.isFinite(count)) throw new Error('rate-limit store returned no count');
    const allowed = count <= policy.limit;
    return {
      allowed,
      limit: policy.limit,
      remaining: Math.max(0, policy.limit - count),
      retryAfterMs: allowed ? 0 : (window + 1) * policy.windowMs - now,
      ...(count === policy.limit + 1 ? { firstRefusal: true } : {}),
    };
  }

  async peek(key: string, policy: RateLimitPolicy, now: number): Promise<RateLimitResult> {
    const window = Math.floor(now / policy.windowMs);
    const res = await this.fetchImpl(`${this.baseUrl}/get/${encodeURIComponent(`rl:${key}:${window}`)}`, {
      headers: { Authorization: `Bearer ${this.token}` },
      signal: AbortSignal.timeout(2000),
    });
    if (!res.ok) throw new Error(`rate-limit store HTTP ${res.status}`);
    const out = (await res.json()) as { result?: unknown };
    const count = out?.result == null ? 0 : Number(out.result);
    if (!Number.isFinite(count)) throw new Error('rate-limit store returned no count');
    const remaining = Math.max(0, policy.limit - count);
    return {
      allowed: remaining > 0,
      limit: policy.limit,
      remaining,
      retryAfterMs: remaining > 0 ? 0 : (window + 1) * policy.windowMs - now,
    };
  }
}

// ── Postgres store (S-D4) ───────────────────────────────────────────────────

/** Runs one statement and gives back its rows (a SELECT, or a WITH ... SELECT around a write). */
export type RowsRunner = (sql: string, params: unknown[]) => Promise<any[]>;

const appRows: RowsRunner = async (sql, params) => (await import('./db-helpers')).query(sql, params as any[]);

/** The key as stored: its SHA-256, so no address, email or user id sits in the table as text. */
export function hashRateKey(key: string): string {
  return createHash('sha256').update(key).digest('hex');
}

/**
 * Fixed-window counters in rate_counters (migrate-288): one atomic upsert per
 * check, shared by every server process. Every attempt in the window counts,
 * refused ones too, so a client that keeps trying while refused waits for the
 * window to end. Rows past their window are deleted at most once per sweep
 * interval per process, after a hit, without holding the request.
 */
export class PostgresRateLimitStore implements RateLimitStore {
  private lastSweep = 0;

  constructor(
    private readonly rows: RowsRunner = appRows,
    private readonly sweepEveryMs = 5 * MINUTE,
  ) {}

  private window(policy: RateLimitPolicy, now: number) {
    const start = Math.floor(now / policy.windowMs) * policy.windowMs;
    return { start: new Date(start).toISOString(), end: start + policy.windowMs };
  }

  async hit(key: string, policy: RateLimitPolicy, now: number): Promise<RateLimitResult> {
    const { start, end } = this.window(policy, now);
    const [row] = await this.rows(
      `WITH counted AS (
         INSERT INTO rate_counters (policy, key_hash, window_start, hits, expires_at)
         VALUES (?, ?, ?::timestamptz, 1, ?::timestamptz)
         ON CONFLICT (policy, key_hash, window_start) DO UPDATE SET hits = rate_counters.hits + 1
         RETURNING hits
       ) SELECT hits FROM counted`,
      [policy.id, hashRateKey(key), start, new Date(end).toISOString()],
    );
    const count = Number(row?.hits);
    if (!Number.isFinite(count) || count < 1) throw new Error('rate-limit store returned no count');
    this.sweep(now);
    const allowed = count <= policy.limit;
    return {
      allowed,
      limit: policy.limit,
      remaining: Math.max(0, policy.limit - count),
      retryAfterMs: allowed ? 0 : Math.max(1, end - now),
      ...(count === policy.limit + 1 ? { firstRefusal: true } : {}),
    };
  }

  async peek(key: string, policy: RateLimitPolicy, now: number): Promise<RateLimitResult> {
    const { start, end } = this.window(policy, now);
    const [row] = await this.rows(
      `SELECT hits FROM rate_counters WHERE policy = ? AND key_hash = ? AND window_start = ?::timestamptz`,
      [policy.id, hashRateKey(key), start],
    );
    const count = row ? Number(row.hits) : 0;
    if (!Number.isFinite(count)) throw new Error('rate-limit store returned no count');
    const remaining = Math.max(0, policy.limit - count);
    return { allowed: remaining > 0, limit: policy.limit, remaining, retryAfterMs: remaining > 0 ? 0 : Math.max(1, end - now) };
  }

  /** Deletes the rows whose window has passed (not awaited by the request). */
  private sweep(now: number): void {
    if (now - this.lastSweep < this.sweepEveryMs) return;
    this.lastSweep = now;
    this.rows(`WITH gone AS (DELETE FROM rate_counters WHERE expires_at < ?::timestamptz RETURNING 1) SELECT count(*) AS n FROM gone`, [
      new Date(now).toISOString(),
    ]).catch((err) => console.warn('[rate-limit] could not delete old counters:', err?.message ?? err));
  }
}

// ── Store selection ──────────────────────────────────────────────────────────

export function createRateLimitStoreFromEnv(
  env: Record<string, string | undefined> = process.env,
): RateLimitStore {
  if (env.RATE_LIMIT_STORE === 'memory') {
    // Each process would count on its own, the limit multiplied by the processes (doc 15 gap 5): said, not refused.
    if (env.NODE_ENV === 'production') console.warn('[rate-limit] RATE_LIMIT_STORE=memory in production: each server process counts on its own; set postgres');
    return new MemoryRateLimitStore();
  }
  if (env.RATE_LIMIT_STORE === 'postgres') return new PostgresRateLimitStore();
  const url = env.UPSTASH_REDIS_REST_URL || env.KV_REST_API_URL;
  const token = env.UPSTASH_REDIS_REST_TOKEN || env.KV_REST_API_TOKEN;
  if (url && token) return new UpstashRestRateLimitStore(url, token);
  // Production counts in the database every process shares (S-D4); dev and tests in memory.
  return env.NODE_ENV === 'production' ? new PostgresRateLimitStore() : new MemoryRateLimitStore();
}

let store: RateLimitStore | null = null;

function getStore(): RateLimitStore {
  if (!store) store = createRateLimitStoreFromEnv();
  return store;
}

/** Replace the backing store (a shared store at startup, a fresh one in tests). */
export function setRateLimitStore(next: RateLimitStore): void {
  store = next;
}

// ── Public helpers ───────────────────────────────────────────────────────────

/** First `x-forwarded-for` hop, then `x-real-ip`, else 'unknown'. */
export function clientIp(request: Request): string {
  const xff = request.headers.get('x-forwarded-for');
  const first = xff?.split(',')[0]?.trim();
  if (first) return first;
  const real = request.headers.get('x-real-ip')?.trim();
  return real || 'unknown';
}

function keyFor(policy: RateLimitPolicy, parts: Array<string | number>): string {
  return [policy.id, ...parts.map((p) => String(p).trim().toLowerCase())].join(':');
}

/** Record one request against `policy` for the caller identified by `parts`. */
export async function rateLimit(
  policy: RateLimitPolicy,
  parts: Array<string | number>,
): Promise<RateLimitResult> {
  try {
    return await getStore().hit(keyFor(policy, parts), policy, Date.now());
  } catch (err: any) {
    return storeFailed(policy, err, 'counting');
  }
}

/** A store error: a failClosed policy refuses for a minute (503), any other allows and warns. */
function storeFailed(policy: RateLimitPolicy, err: any, doing: string): RateLimitResult {
  if (policy.failClosed) {
    console.error(`[rate-limit] store error ${doing}, refusing (${policy.id} fails closed):`, err?.message ?? err);
    return { allowed: false, limit: policy.limit, remaining: 0, retryAfterMs: MINUTE, unavailable: true };
  }
  console.warn(`[rate-limit] store error ${doing}, allowing request (${policy.id}):`, err?.message ?? err);
  return { allowed: true, limit: policy.limit, remaining: policy.limit, retryAfterMs: 0 };
}

/**
 * What is left for the caller under `policy`, without using any of it. A
 * store that cannot peek answers "the full allowance"; a store that fails
 * follows the policy's rule, as rateLimit does (failClosed refuses).
 */
export async function rateLimitStatus(
  policy: RateLimitPolicy,
  parts: Array<string | number>,
): Promise<RateLimitResult> {
  const full = { allowed: true, limit: policy.limit, remaining: policy.limit, retryAfterMs: 0 };
  try {
    const s = getStore();
    return s.peek ? await s.peek(keyFor(policy, parts), policy, Date.now()) : full;
  } catch (err: any) {
    return storeFailed(policy, err, 'reading status');
  }
}

/** A wait as a person reads it: seconds under a minute, else whole minutes (rounded up), never "3390 seconds". */
export function waitWords(seconds: number): string {
  if (seconds < 60) return `${seconds} second${seconds === 1 ? '' : 's'}`
  const m = Math.ceil(seconds / 60)
  if (m <= 90) return `about ${m} minute${m === 1 ? '' : 's'}`
  const h = Math.round(m / 6) / 10
  return `about ${h.toLocaleString('en-US')} hour${h === 1 ? '' : 's'}`
}

/** A 429 carrying Retry-After (seconds) and the usual X-RateLimit headers. */
export function rateLimitResponse(
  result: RateLimitResult,
  extra: Record<string, unknown> = {},
): NextResponse {
  const retryAfter = Math.max(1, Math.ceil(result.retryAfterMs / 1000));
  if (result.unavailable) {
    return NextResponse.json(
      { error: `This is paused for a moment: the check on repeated attempts is not answering. Try again in ${waitWords(retryAfter)}.`, retry_after: retryAfter, ...extra },
      { status: 503, headers: { 'Retry-After': String(retryAfter) } },
    );
  }
  return NextResponse.json(
    {
      error: `Too many requests. Try again in ${waitWords(retryAfter)}.`,
      retry_after: retryAfter,
      ...extra,
    },
    {
      status: 429,
      headers: {
        'Retry-After': String(retryAfter),
        'X-RateLimit-Limit': String(result.limit),
        'X-RateLimit-Remaining': '0',
      },
    },
  );
}

/**
 * null when the request may proceed; otherwise the 429 to return.
 * `onResult` sees the count, for a route that reports what is left.
 */
export async function enforceRateLimit(
  policy: RateLimitPolicy,
  parts: Array<string | number>,
  extra?: Record<string, unknown>,
  onResult?: (result: RateLimitResult) => void,
): Promise<NextResponse | null> {
  const result = await rateLimit(policy, parts);
  onResult?.(result);
  return result.allowed ? null : rateLimitResponse(result, extra);
}

// ── Request-size guards ──────────────────────────────────────────────────────

export class PayloadTooLargeError extends Error {
  constructor(public readonly limit: number) {
    super(`Request body exceeds ${limit} bytes`);
    this.name = 'PayloadTooLargeError';
  }
}

/** The declared Content-Length, or null when absent or malformed. */
export function declaredContentLength(request: Request): number | null {
  const raw = request.headers.get('content-length');
  if (raw === null || !/^\d+$/.test(raw.trim())) return null;
  return Number(raw);
}

/**
 * Read the body, giving up as soon as it passes `maxBytes`. Covers chunked
 * uploads that declare no Content-Length, which a header check alone misses.
 */
export async function readBodyCapped(request: Request, maxBytes: number): Promise<Uint8Array> {
  const declared = declaredContentLength(request);
  if (declared !== null && declared > maxBytes) throw new PayloadTooLargeError(maxBytes);
  if (!request.body) return new Uint8Array(0);

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      reader.cancel().catch(() => {});
      throw new PayloadTooLargeError(maxBytes);
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}
